import { useCallback, useEffect, useState } from 'react';
import { api } from './apiClient';
import { logger } from './logger';
import { getChatLastSeenMap } from './storage';

// There's no backend endpoint for conversation-list unread counts, so this
// is computed client-side from endpoints the app already calls: the latest
// message's seq per conversation, diffed against the "last seen" seq that
// useGroupChat/useDirectChat record locally every time they mark a
// conversation read (see storage.ts's chat-last-seen helpers).

async function latestSeq(conversationId: string): Promise<number> {
    const data = await api.get(`/chat/conversations/${conversationId}/messages?limit=1`) as any;
    const msgs: any[] = Array.isArray(data) ? data : [];
    return msgs.length > 0 ? Math.max(...msgs.map(m => m.seq as number)) : 0;
}

export interface UnreadCounts {
    groupUnread: number;
    directUnread: Record<string, number>;
    totalUnread: number;
    loading: boolean;
    refresh: () => Promise<void>;
}

/** `directPersonIds` — the other circle members' user_ids to check DM unread counts for. */
export function useUnreadCounts(directPersonIds: string[]): UnreadCounts {
    const idsKey = directPersonIds.join(',');
    const [groupUnread, setGroupUnread] = useState(0);
    const [directUnread, setDirectUnread] = useState<Record<string, number>>({});
    const [loading, setLoading] = useState(false);

    const refresh = useCallback(async () => {
        const ids = idsKey ? idsKey.split(',') : [];
        setLoading(true);
        try {
            const lastSeen = await getChatLastSeenMap();

            const groupPromise = (async () => {
                const conv = await api.get('/chat/group-channel') as any;
                const seq = await latestSeq(conv.id);
                setGroupUnread(Math.max(0, seq - (lastSeen[conv.id] ?? 0)));
            })().catch((e) => logger.warn('[useUnreadCounts] group failed:', e));

            const directPromise = Promise.all(ids.map(async (personId) => {
                try {
                    const conv = await api.post('/chat/conversations', { target_user_id: personId }) as any;
                    const seq = await latestSeq(conv.id);
                    return [personId, Math.max(0, seq - (lastSeen[conv.id] ?? 0))] as const;
                } catch (e) {
                    logger.warn('[useUnreadCounts] direct failed:', personId, e);
                    return [personId, 0] as const;
                }
            })).then(results => setDirectUnread(Object.fromEntries(results)));

            await Promise.all([groupPromise, directPromise]);
        } finally {
            setLoading(false);
        }
    }, [idsKey]);

    useEffect(() => { refresh(); }, [refresh]);

    const totalUnread = groupUnread + Object.values(directUnread).reduce((a, b) => a + b, 0);
    return { groupUnread, directUnread, totalUnread, loading, refresh };
}
