/**
 * useIncidentWebSocket
 *
 * Manages the WebSocket connection to an active incident, including:
 *   - Auto-reconnect with exponential backoff
 *   - Heartbeat + location push every 20s
 *   - last_seq tracking so we don't replay already-seen messages after reconnect
 *   - Handles: snapshot, message.new, action.new, incident.updated, participant.location
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { AppState } from 'react-native';
import { API_BASE_URL, getAccessToken } from './apiClient';
import { getCurrentTimestamp } from './storage';
import { classifyIncident } from './sosApi';
import type { TimelineEntry } from '../types';

const WS_BASE = (API_BASE_URL || '').replace(/^http/, 'ws') + '/incidents';
const HEARTBEAT_INTERVAL_MS = 20_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;

// Maps backend incident/participant status to a RESPONSE_STEPS index (0-3)
function statusToStep(status: string): number | null {
    const s = status?.toLowerCase();
    if (s === 'alerted' || s === 'triggered') return 0;
    if (s === 'active' || s === 'monitoring') return 1;
    if (s === 'dispatched' || s === 'en_route') return 2;
    if (s === 'on_scene' || s === 'arrived' || s === 'resolved') return 3;
    return null;
}

export function mapRawMessage(rawMsg: any): TimelineEntry {
    const sType = (rawMsg.sender_type || rawMsg.type_tag || '').toLowerCase();
    const mType = (rawMsg.message_type || '').toLowerCase();
    const senderName: string = rawMsg.sender_name || rawMsg.meta?.sender_name || '';

    const isAi = sType === 'edge_ai' || sType === 'ai' || mType === 'ai_action' || mType === 'ai_advice';
    const isTranscript = mType === 'audio_transcript';

    let senderDisplay: string;
    if (isAi) senderDisplay = 'dar1';
    else if (sType === 'initiator' || sType === 'lone_worker') senderDisplay = 'YOU';
    else if (sType === 'responder') senderDisplay = `RESPONDER (${senderName || 'Responder'})`;
    else if (sType === 'operator' || sType === 'human' || sType === 'dispatcher') senderDisplay = senderName || 'DISPATCH CENTER';
    else if (sType === 'system') senderDisplay = 'SYSTEM';
    else senderDisplay = senderName || sType.toUpperCase() || 'SYSTEM';

    let entryType: TimelineEntry['type'];
    if (isTranscript) entryType = 'AUDIO_TRANSCRIPT';
    else if (isAi) entryType = mType === 'ai_action' ? 'AI_ACTION' : 'AI_ADVICE';
    else entryType = 'HUMAN_MESSAGE';

    return {
        id: rawMsg.id || `ws-${Date.now()}`,
        type: entryType,
        sender: senderDisplay,
        timestamp: rawMsg.created_at
            ? new Date(rawMsg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : getCurrentTimestamp(),
        content: rawMsg.content,
        badge: isAi && mType === 'ai_action' ? 'ACTION' : (isAi ? 'ADVICE' : undefined),
    };
}

export interface TranscriptChunkEvent {
    sessionId: string;
    chunkIndex: number;
    text: string;
    offsetMs?: number;
    chunkCount: number;
}

export interface WSHookOptions {
    incidentId: string;
    /** Called with a new TimelineEntry whenever message.new or action.new arrives */
    onMessage: (entry: TimelineEntry) => void;
    /** Called when the incident is resolved remotely */
    onResolved: () => void;
    /** Called with the full incident payload when incident.updated fires */
    onIncidentUpdated?: (data: any) => void;
    /** Latest GPS position — sent to server on each heartbeat */
    latestLocation?: React.MutableRefObject<{ lat: number; lng: number; accuracy: number | undefined } | null>;
    /** Called when a worker opens a live transcript session (dashboard: open live panel) */
    onTranscriptSessionStarted?: (data: { sessionId: string; senderId: string; senderName: string; startedAt: string }) => void;
    /** Called on each transcript chunk — replace existing entry if same chunkIndex (interim→final correction) */
    onTranscriptChunk?: (event: TranscriptChunkEvent) => void;
    /** Called when the session is finalized (dashboard: close live panel) */
    onTranscriptSessionFinalized?: (data: { sessionId: string; messageId: string; chunkCount: number }) => void;
}

export type WSTelemetryEventType =
    | 'battery'
    | 'connectivity'
    | 'location'
    | 'speed'
    | 'heart_rate'
    | 'fall_detected'
    | 'audio_analysis'
    | 'custom';

export interface WSHookResult {
    connected: boolean;
    /** Index into RESPONSE_STEPS array, driven by incident.updated events */
    responseStep: number;
    /** Send a raw object over the WS (no-op if not connected) */
    send: (payload: object) => void;
    /**
     * Send a telemetry event over the WS connection.
     * Shape: { "type": "telemetry", "event_type": "...", "data": { ... } }
     */
    sendTelemetry: (eventType: WSTelemetryEventType, data: Record<string, unknown>) => void;
}

export function useIncidentWebSocket({
    incidentId,
    onMessage,
    onResolved,
    onIncidentUpdated,
    latestLocation,
    onTranscriptSessionStarted,
    onTranscriptChunk,
    onTranscriptSessionFinalized,
}: WSHookOptions): WSHookResult {
    const [connected, setConnected] = useState(false);
    const [responseStep, setResponseStep] = useState(1); // start at 'Monitoring'

    const wsRef = useRef<WebSocket | null>(null);
    const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectAttemptRef = useRef(0);
    const lastSeqRef = useRef<number | undefined>(undefined);
    const mountedRef = useRef(true);

    // Keep refs to callbacks so the WebSocket handler always calls the latest version
    const onMessageRef = useRef(onMessage);
    const onResolvedRef = useRef(onResolved);
    const onIncidentUpdatedRef = useRef(onIncidentUpdated);
    const onTranscriptSessionStartedRef = useRef(onTranscriptSessionStarted);
    const onTranscriptChunkRef = useRef(onTranscriptChunk);
    const onTranscriptSessionFinalizedRef = useRef(onTranscriptSessionFinalized);
    onMessageRef.current = onMessage;
    onResolvedRef.current = onResolved;
    onIncidentUpdatedRef.current = onIncidentUpdated;
    onTranscriptSessionStartedRef.current = onTranscriptSessionStarted;
    onTranscriptChunkRef.current = onTranscriptChunk;
    onTranscriptSessionFinalizedRef.current = onTranscriptSessionFinalized;

    const clearHeartbeat = () => {
        if (heartbeatRef.current) {
            clearInterval(heartbeatRef.current);
            heartbeatRef.current = null;
        }
    };

    const send = useCallback((payload: object) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify(payload));
        }
    }, []);

    const connect = useCallback(async () => {
        if (!mountedRef.current) return;

        const token = await getAccessToken();
        if (!mountedRef.current) return;

        const url = [
            `${WS_BASE}/${incidentId}/ws?token=${token ?? 'anonymous'}`,
            lastSeqRef.current != null ? `&last_seq=${lastSeqRef.current}` : '',
        ].join('');

        const ws = new WebSocket(url);
        wsRef.current = ws;

        ws.onopen = () => {
            if (!mountedRef.current) { ws.close(); return; }
            console.log('[WS] Connected to incident', incidentId);
            setConnected(true);
            reconnectAttemptRef.current = 0;

            clearHeartbeat();
            heartbeatRef.current = setInterval(() => {
                if (ws.readyState !== WebSocket.OPEN) return;
                ws.send(JSON.stringify({ type: 'heartbeat' }));
                if (latestLocation?.current) {
                    const { lat, lng, accuracy } = latestLocation.current;
                    ws.send(JSON.stringify({ type: 'location', lat, lng, accuracy_m: accuracy ?? 0 }));
                }
            }, HEARTBEAT_INTERVAL_MS);
        };

        ws.onmessage = (event) => {
            if (!mountedRef.current) return;
            let data: any;
            try { data = JSON.parse(event.data); } catch { return; }

            // Track sequence for resume-on-reconnect
            if (data.seq != null) lastSeqRef.current = data.seq;

            switch (data.type) {
                case 'server_ping':
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({ type: 'heartbeat' }));
                    }
                    return;
                case 'snapshot': {
                    // Initial dump — replay any messages we haven't seen
                    const messages: any[] = data.messages ?? [];
                    messages.forEach(msg => {
                        onMessageRef.current(mapRawMessage(msg));
                        // Advance lastSeq so reconnects use the correct replay point
                        if (msg.seq != null && (lastSeqRef.current == null || msg.seq > lastSeqRef.current)) {
                            lastSeqRef.current = msg.seq;
                        }
                    });
                    if (data.incident?.status) {
                        const step = statusToStep(data.incident.status);
                        if (step != null) setResponseStep(step);
                    }
                    break;
                }
                case 'message.new':
                case 'message.created': {
                    const raw = data.message ?? data;
                    if (raw?.content) onMessageRef.current(mapRawMessage(raw));
                    break;
                }
                case 'action.new': {
                    // Surface actions as AI timeline entries
                    const action = data.action ?? data;
                    onMessageRef.current({
                        id: action.id ?? `action-${Date.now()}`,
                        type: 'AI_ACTION',
                        badge: 'ACTION',
                        sender: 'dar1',
                        timestamp: getCurrentTimestamp(),
                        content: action.description ?? action.content ?? JSON.stringify(action),
                    });
                    break;
                }
                case 'incident.updated': {
                    const incident = data.incident ?? data;
                    if (incident?.status) {
                        const step = statusToStep(incident.status);
                        if (step != null) setResponseStep(step);
                        // Check for resolution
                        if (['resolved', 'cancelled'].includes(incident.status?.toLowerCase())) {
                            onResolvedRef.current();
                        }
                    }
                    onIncidentUpdatedRef.current?.(incident);
                    break;
                }
                case 'incident.resolved':
                case 'incident_resolved':
                    onResolvedRef.current();
                    break;
                case 'transcript.session_started':
                    onTranscriptSessionStartedRef.current?.({
                        sessionId: data.session_id,
                        senderId: data.sender_id,
                        senderName: data.sender_name,
                        startedAt: data.started_at,
                    });
                    break;
                case 'transcript.chunk':
                    onTranscriptChunkRef.current?.({
                        sessionId: data.session_id,
                        chunkIndex: data.chunk_index,
                        text: data.text,
                        offsetMs: data.offset_ms,
                        chunkCount: data.chunk_count,
                    });
                    break;
                case 'transcript.session_finalized':
                    onTranscriptSessionFinalizedRef.current?.({
                        sessionId: data.session_id,
                        messageId: data.message_id,
                        chunkCount: data.chunk_count,
                    });
                    break;
                case 'voice.call_updated': {
                    // When the Twilio call ends, the backend has the recording and will
                    // transcribe + classify via Whisper. We trigger Step 2 here so the
                    // backend assigns the correct SOP and starts the agent.
                    const call = data.call ?? data;
                    const terminalStatuses = ['completed', 'failed', 'busy', 'no-answer', 'canceled'];
                    if (call?.status && terminalStatuses.includes(call.status)) {
                        classifyIncident(incidentId, {}).catch(() => { });
                    }
                    break;
                }
                // participant.location is a map concern — not surfaced in the text timeline
                default:
                    break;
            }
        };

        ws.onerror = (e) => {
            console.warn('[WS] Error on incident', incidentId, e);
        };

        ws.onclose = (e) => {
            clearHeartbeat();
            setConnected(false);
            console.log('[WS] Closed, code:', e.code);

            if (!mountedRef.current) return;
            // Don't reconnect on clean close (1000) or policy violation (1008)
            if (e.code === 1000 || e.code === 1008) return;

            // Exponential backoff
            const attempt = reconnectAttemptRef.current++;
            const delay = Math.min(RECONNECT_BASE_MS * Math.pow(2, attempt), RECONNECT_MAX_MS);
            console.log(`[WS] Reconnecting in ${delay}ms (attempt ${attempt + 1})`);
            reconnectTimerRef.current = setTimeout(connect, delay);
        };
    }, [incidentId, latestLocation]);

    useEffect(() => {
        if (!incidentId || !/^[0-9a-f-]{36}$/i.test(incidentId)) return;

        mountedRef.current = true;
        connect();

        const appStateSub = AppState.addEventListener('change', (state) => {
            if (state === 'active' && wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(JSON.stringify({ type: 'heartbeat' }));
            }
        });

        return () => {
            mountedRef.current = false;
            clearHeartbeat();
            if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
            wsRef.current?.close(1000, 'unmount');
            wsRef.current = null;
            appStateSub.remove();
        };
    }, [incidentId]);

    const sendTelemetry = useCallback((eventType: WSTelemetryEventType, data: Record<string, unknown>) => {
        send({ type: 'telemetry', event_type: eventType, data });
    }, [send]);

    return { connected, responseStep, send, sendTelemetry };
}
