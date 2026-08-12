import { useState, useEffect, useRef, useCallback } from 'react';
import { api, getAccessToken, API_BASE_URL } from './apiClient';
import { logger } from './logger';
import { setChatLastSeenSeq } from './storage';
import type { DirectChatMessage, MediaUploadResult } from './useDirectChat';

export type { DirectChatMessage };

const HEARTBEAT_MS = 20_000;
const RECONNECT_BASE_MS = 2_000;
const RECONNECT_MAX_MS = 30_000;
const PAGE_SIZE = 50;

export interface ConversationMember {
    user_id: string;
    name: string;
    last_read_seq: number;
    joined_at: string;
}

async function getGroupChannel(): Promise<{ id: string; members: ConversationMember[] }> {
    try {
        const conv = await api.get('/chat/group-channel') as any;
        return { id: conv.id as string, members: (conv.members ?? []) as ConversationMember[] };
    } catch (e) {
        logger.error('[useGroupChat] getGroupChannel failed:', e);
        throw e;
    }
}

async function fetchMessages(conversationId: string, beforeSeq?: number): Promise<DirectChatMessage[]> {
    try {
        const qs = beforeSeq != null
            ? `?before_seq=${beforeSeq}&limit=${PAGE_SIZE}`
            : `?limit=${PAGE_SIZE}`;
        const data = await api.get(`/chat/conversations/${conversationId}/messages${qs}`) as any;
        return Array.isArray(data) ? data : [];
    } catch (e) {
        logger.error('[useGroupChat] fetchMessages failed:', e);
        throw e;
    }
}

async function postMessage(conversationId: string, content: string, metadata?: Record<string, any>): Promise<DirectChatMessage> {
    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content,
            message_type: 'text',
            ...(metadata ? { metadata } : {}),
        }) as any;
    } catch (e) {
        logger.error('[useGroupChat] postMessage failed:', e);
        throw e;
    }
}

async function uploadChatMedia(conversationId: string, fileUri: string, filename: string, contentType: string): Promise<MediaUploadResult> {
    try {
        const token = await getAccessToken();
        const formData = new FormData();
        formData.append('file', { uri: fileUri, name: filename, type: contentType } as any);
        const response = await fetch(`${API_BASE_URL}/chat/conversations/${conversationId}/media`, {
            method: 'POST',
            body: formData,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) throw new Error(`Media upload failed: ${response.status}`);
        const raw = await response.json();
        return (raw.data ?? raw) as MediaUploadResult;
    } catch (e) {
        logger.error('[useGroupChat] uploadChatMedia failed:', e);
        throw e;
    }
}

async function postImageMessage(conversationId: string, media: MediaUploadResult, caption: string): Promise<DirectChatMessage> {
    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content: caption || media.file_name,
            message_type: 'image',
            metadata: media,
        }) as any;
    } catch (e) {
        logger.error('[useGroupChat] postImageMessage failed:', e);
        throw e;
    }
}

async function postFileMessage(conversationId: string, media: MediaUploadResult): Promise<DirectChatMessage> {
    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content: media.file_name,
            message_type: 'file',
            metadata: media,
        }) as any;
    } catch (e) {
        logger.error('[useGroupChat] postFileMessage failed:', e);
        throw e;
    }
}

async function postVoiceMessage(conversationId: string, media: MediaUploadResult, durationS?: number): Promise<DirectChatMessage> {
    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content: '',
            message_type: 'voice',
            metadata: { url: media.url, duration_s: durationS },
        }) as any;
    } catch (e) {
        logger.error('[useGroupChat] postVoiceMessage failed:', e);
        throw e;
    }
}

async function postVideoMessage(conversationId: string, media: MediaUploadResult, caption: string): Promise<DirectChatMessage> {
    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content: caption || media.file_name,
            message_type: 'video',
            metadata: media,
        }) as any;
    } catch (e) {
        logger.error('[useGroupChat] postVideoMessage failed:', e);
        throw e;
    }
}

function markRead(conversationId: string, lastReadSeq: number): void {
    setChatLastSeenSeq(conversationId, lastReadSeq).catch(() => {});
    api.post(`/chat/conversations/${conversationId}/read`, { last_read_seq: lastReadSeq })
        .catch((e) => logger.warn('[useGroupChat] markRead failed:', e));
}

export interface UseGroupChatResult {
    messages: DirectChatMessage[];
    members: ConversationMember[];
    isLoading: boolean;
    connected: boolean;
    hasMore: boolean;
    sendMessage: (text: string, metadata?: Record<string, any>) => Promise<void>;
    uploadMedia: (fileUri: string, filename: string, contentType: string) => Promise<MediaUploadResult>;
    sendImageMessage: (media: MediaUploadResult, caption: string) => Promise<void>;
    sendFileMessage: (media: MediaUploadResult) => Promise<void>;
    sendVoiceMessage: (media: MediaUploadResult, durationS?: number) => Promise<void>;
    sendVideoMessage: (media: MediaUploadResult, caption: string) => Promise<void>;
    loadMore: () => Promise<void>;
}

export function useGroupChat(): UseGroupChatResult {
    const [conversationId, setConversationId] = useState<string | null>(null);
    const [messages, setMessages] = useState<DirectChatMessage[]>([]);
    const [members, setMembers] = useState<ConversationMember[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [connected, setConnected] = useState(false);
    const [hasMore, setHasMore] = useState(false);

    const mountedRef = useRef(true);
    const wsRef = useRef<WebSocket | null>(null);
    const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const reconnectAttemptRef = useRef(0);
    const convIdRef = useRef<string | null>(null);
    const minSeqRef = useRef<number>(Infinity);

    const merge = useCallback((incoming: DirectChatMessage[]) => {
        if (!incoming.length) return;
        setMessages(prev => {
            const byId = new Map(prev.map(m => [m.id, m]));
            for (const m of incoming) byId.set(m.id, m);
            return Array.from(byId.values())
                .filter(m => !m.deleted_at)
                .sort((a, b) => a.seq - b.seq);
        });
        for (const m of incoming) {
            if (m.seq < minSeqRef.current) minSeqRef.current = m.seq;
        }
    }, []);

    // Initialize: get/create group channel then load initial messages
    useEffect(() => {
        mountedRef.current = true;
        setIsLoading(true);
        let cancelled = false;

        (async () => {
            try {
                const { id: convId, members: convMembers } = await getGroupChannel();
                if (cancelled || !mountedRef.current) return;
                convIdRef.current = convId;
                setConversationId(convId);
                setMembers(convMembers);

                const msgs = await fetchMessages(convId);
                if (cancelled || !mountedRef.current) return;
                merge(msgs);
                setHasMore(msgs.length === PAGE_SIZE);
                if (msgs.length > 0) {
                    markRead(convId, Math.max(...msgs.map(m => m.seq)));
                }
            } catch (e) {
                logger.error('[useGroupChat] Failed to initialize group chat:', e);
            }
            finally {
                if (!cancelled && mountedRef.current) setIsLoading(false);
            }
        })();

        return () => { cancelled = true; };
    }, [merge]);

    // WebSocket for real-time messages
    useEffect(() => {
        if (!conversationId) return;
        mountedRef.current = true;

        const clearHb = () => {
            if (heartbeatRef.current) { clearInterval(heartbeatRef.current); heartbeatRef.current = null; }
        };

        const connect = async () => {
            if (!mountedRef.current) return;
            const token = await getAccessToken();
            if (!mountedRef.current) return;

            const wsUrl = `${(API_BASE_URL || '').replace(/^http/, 'ws')}/chat/conversations/${conversationId}/ws?token=${token ?? ''}`;
            let ws: WebSocket;
            try {
                ws = new WebSocket(wsUrl);
            } catch (e) {
                logger.error('[useGroupChat] WebSocket construction failed:', e);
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

                switch (data.type) {
                    case 'snapshot':
                        merge(data.messages ?? []);
                        break;
                    case 'message.new': {
                        const msg: DirectChatMessage = data.message;
                        if (msg?.id) {
                            merge([msg]);
                            if (convIdRef.current) markRead(convIdRef.current, msg.seq);
                        }
                        break;
                    }
                    case 'message.updated':
                    case 'message.deleted': {
                        const msg: DirectChatMessage = data.message;
                        if (msg?.id) merge([msg]);
                        break;
                    }
                    default:
                        break;
                }
            };

            ws.onerror = (e) => logger.warn('[useGroupChat] WebSocket error:', e);

            ws.onclose = (e) => {
                clearHb();
                setConnected(false);
                if (!mountedRef.current) return;
                if (e.code === 1000 || e.code === 4001 || e.code === 4004) return;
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
    }, [conversationId, merge]);

    const sendMessage = useCallback(async (text: string, metadata?: Record<string, any>) => {
        if (!convIdRef.current) return;
        const msg = await postMessage(convIdRef.current, text, metadata);
        merge([msg]);
    }, [merge]);

    const uploadMedia = useCallback((fileUri: string, filename: string, contentType: string): Promise<MediaUploadResult> => {
        if (!convIdRef.current) return Promise.reject(new Error('Conversation not ready'));
        return uploadChatMedia(convIdRef.current, fileUri, filename, contentType);
    }, []);

    const sendImageMessage = useCallback(async (media: MediaUploadResult, caption: string) => {
        if (!convIdRef.current) return;
        const msg = await postImageMessage(convIdRef.current, media, caption);
        merge([msg]);
    }, [merge]);

    const sendFileMessage = useCallback(async (media: MediaUploadResult) => {
        if (!convIdRef.current) return;
        const msg = await postFileMessage(convIdRef.current, media);
        merge([msg]);
    }, [merge]);

    const sendVoiceMessage = useCallback(async (media: MediaUploadResult, durationS?: number) => {
        if (!convIdRef.current) return;
        const msg = await postVoiceMessage(convIdRef.current, media, durationS);
        merge([msg]);
    }, [merge]);

    const sendVideoMessage = useCallback(async (media: MediaUploadResult, caption: string) => {
        if (!convIdRef.current) return;
        const msg = await postVideoMessage(convIdRef.current, media, caption);
        merge([msg]);
    }, [merge]);

    const loadMore = useCallback(async () => {
        if (!convIdRef.current || minSeqRef.current <= 1) return;
        const older = await fetchMessages(convIdRef.current, minSeqRef.current);
        setHasMore(older.length === PAGE_SIZE);
        merge(older);
    }, [merge]);

    return { messages, members, isLoading, connected, hasMore, sendMessage, uploadMedia, sendImageMessage, sendFileMessage, sendVoiceMessage, sendVideoMessage, loadMore };
}
