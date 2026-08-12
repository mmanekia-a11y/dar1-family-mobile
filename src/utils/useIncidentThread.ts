/**
 * useIncidentThread
 *
 * Shared hook for incident message management:
 *   - Initial REST fetch of messages
 *   - WebSocket subscription (reconnect with exponential backoff, heartbeat)
 *   - last_seq tracking for reconnect replay
 *   - 5-second fallback poll to catch any WS gaps
 *   - Dedup merge so WS + poll + REST never double-render a message
 *   - sendMessage via HTTP POST
 *
 * Used by both IncidentThreadScreen (B2C responder) and TimelineScreen (worker).
 * TimelineScreen keeps useIncidentWebSocket on top for location heartbeats,
 * voice transcript events, and telemetry — those are not this hook's concern.
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { api, getAccessToken, API_BASE_URL } from './apiClient';
import { logger } from './logger';

const HEARTBEAT_MS = 20_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
const POLL_MS = 5_000;

export interface ThreadMessage {
    id: string;
    incident_id: string;
    sender_type: 'human' | 'ai' | 'system';
    sender_id: string | null;
    sender_name: string;
    message_type: string;
    content: string;
    seq: number;
    metadata: Record<string, any>;
    created_at: string;
}

function isValidUuid(id: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

async function fetchMessages(incidentId: string): Promise<ThreadMessage[]> {
    try {
        const data = await api.get(`/incidents/${incidentId}/messages`) as any;
        return Array.isArray(data) ? data : [];
    } catch (e) {
        logger.error('[useIncidentThread] fetchMessages failed:', e);
        throw e;
    }
}

async function postMessage(incidentId: string, content: string): Promise<ThreadMessage> {
    try {
        return await api.post(`/incidents/${incidentId}/messages`, {
            content,
            message_type: 'text',
        }) as any;
    } catch (e) {
        logger.error('[useIncidentThread] postMessage failed:', e);
        throw e;
    }
}

export interface UseIncidentThreadOptions {
    readOnly?: boolean;
    onResolved?: () => void;
}

export interface UseIncidentThreadResult {
    messages: ThreadMessage[];
    isLoading: boolean;
    isResolved: boolean;
    connected: boolean;
    sendMessage: (text: string) => Promise<void>;
}

export function useIncidentThread(
    incidentId: string,
    { readOnly = false, onResolved }: UseIncidentThreadOptions = {},
): UseIncidentThreadResult {
    const [messages, setMessages] = useState<ThreadMessage[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isResolved, setIsResolved] = useState(false);
    const [connected, setConnected] = useState(false);

    const lastSeqRef = useRef(0);
    const mountedRef = useRef(true);
    const wsRef = useRef<WebSocket | null>(null);
    const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectAttemptRef = useRef(0);
    const onResolvedRef = useRef(onResolved);
    onResolvedRef.current = onResolved;

    // Stable dedup merge — appends only messages not already present, sorts by seq
    const merge = useCallback((incoming: ThreadMessage[]) => {
        if (!incoming.length) return;
        setMessages(prev => {
            const ids = new Set(prev.map(m => m.id));
            const newOnes = incoming.filter(m => !ids.has(m.id));
            if (!newOnes.length) return prev;
            return [...prev, ...newOnes].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
        });
        const maxSeq = Math.max(...incoming.map(m => m.seq ?? 0));
        if (maxSeq > lastSeqRef.current) lastSeqRef.current = maxSeq;
    }, []);

    // Initial load: messages + incident status
    useEffect(() => {
        if (!isValidUuid(incidentId)) { setIsLoading(false); return; }
        mountedRef.current = true;
        let cancelled = false;
        setIsLoading(true);

        (async () => {
            try {
                const [msgs, detail] = await Promise.all([
                    fetchMessages(incidentId),
                    api.get(`/incidents/${incidentId}`) as Promise<any>,
                ]);
                if (cancelled || !mountedRef.current) return;
                merge(msgs);
                const status = (detail?.status ?? detail?.data?.status ?? '').toLowerCase();
                if (status === 'resolved' || status === 'cancelled') setIsResolved(true);
            } catch (e) {
                logger.error('[useIncidentThread] Failed to load initial thread state:', e);
            }
            finally {
                if (!cancelled && mountedRef.current) setIsLoading(false);
            }
        })();

        return () => { cancelled = true; };
    }, [incidentId, merge]);

    // WebSocket (skip for read-only past incidents)
    useEffect(() => {
        if (readOnly || !isValidUuid(incidentId)) return;
        mountedRef.current = true;

        const clearHb = () => {
            if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
        };

        const connect = async () => {
            if (!mountedRef.current) return;
            const token = await getAccessToken();
            if (!mountedRef.current) return;

            const wsUrl = `${(API_BASE_URL || '').replace(/^http/, 'ws')}/incidents/${incidentId}/ws?token=${token ?? 'anonymous'}&last_seq=${lastSeqRef.current}`;
            let ws: WebSocket;
            try {
                ws = new WebSocket(wsUrl);
            } catch (e) {
                logger.error('[useIncidentThread] WebSocket construction failed:', e);
                return;
            }
            wsRef.current = ws;

            ws.onopen = () => {
                if (!mountedRef.current) { ws.close(); return; }
                setConnected(true);
                reconnectAttemptRef.current = 0;
                clearHb();
                heartbeatRef.current = setInterval(() => {
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ type: 'heartbeat' }));
                    }
                }, HEARTBEAT_MS);
            };

            ws.onmessage = (event) => {
                if (!mountedRef.current) return;
                let data: any;
                try { data = JSON.parse(event.data); } catch { return; }
                if (data.seq != null && data.seq > lastSeqRef.current) lastSeqRef.current = data.seq;

                switch (data.type) {
                    case 'server_ping':
                        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'heartbeat' }));
                        break;
                    case 'snapshot':
                        merge(data.messages ?? []);
                        break;
                    case 'message.new':
                    case 'message.created': {
                        const msg: ThreadMessage = data.message ?? data;
                        if (msg?.id) merge([msg]);
                        break;
                    }
                    case 'incident.updated':
                    case 'incident.status_changed': {
                        const status = (data.incident?.status ?? data.status ?? '').toLowerCase();
                        if (status === 'resolved' || status === 'cancelled') {
                            setIsResolved(true);
                            onResolvedRef.current?.();
                        }
                        break;
                    }
                    case 'incident.resolved':
                    case 'incident_resolved':
                        setIsResolved(true);
                        onResolvedRef.current?.();
                        break;
                    default:
                        break;
                }
            };

            ws.onerror = (e) => logger.warn('[useIncidentThread] WebSocket error:', e);

            ws.onclose = (e) => {
                clearHb();
                setConnected(false);
                if (!mountedRef.current) return;
                if (e.code === 1000 || e.code === 1008) return;
                const attempt = reconnectAttemptRef.current++;
                const delay = Math.min(RECONNECT_BASE_MS * Math.pow(2, attempt), RECONNECT_MAX_MS);
                reconnectTimerRef.current = setTimeout(connect, delay);
            };
        };

        connect();

        return () => {
            mountedRef.current = false;
            clearHb();
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            wsRef.current?.close(1000, 'unmount');
            wsRef.current = null;
        };
    }, [incidentId, readOnly, merge]);

    // Fallback poll — catches messages that slipped through WS gaps
    useEffect(() => {
        if (readOnly || !isValidUuid(incidentId)) return;
        const id = setInterval(async () => {
            try {
                merge(await fetchMessages(incidentId));
            } catch (e) {
                logger.warn('[useIncidentThread] Fallback poll failed:', e);
            }
        }, POLL_MS);
        return () => clearInterval(id);
    }, [incidentId, readOnly, merge]);

    const sendMessage = useCallback(async (text: string) => {
        const msg = await postMessage(incidentId, text);
        merge([msg]);
    }, [incidentId, merge]);

    return { messages, isLoading, isResolved, connected, sendMessage };
}
