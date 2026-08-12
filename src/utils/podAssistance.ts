/**
 * "Need Pod assistance" — posts a help request for a calendar event into the
 * family group chat, framed as a prompt from Dar1.
 *
 * There's no bot/service account on the backend, so this rides on the
 * requester's own authenticated session; GroupChatScreen recognizes messages
 * carrying `meta.type === 'pod_assistance_request'` and renders them with the
 * Dar1 avatar/name regardless of the real sender, so it reads as Dar1 relaying
 * the request to the Pod rather than as the requester's own chat message.
 */
import { api } from './apiClient';
import { logger } from './logger';
import type { DirectChatMessage } from './useDirectChat';
import type { PodAssistanceNeed } from '../types';

export type ActivePodAssistance = Exclude<PodAssistanceNeed, 'none'>;

export interface PodAssistanceRequestMeta {
    type: 'pod_assistance_request';
    assistance_type: ActivePodAssistance;
    event_id: string;
    event_title: string;
    event_date: string; // ISO
    event_time: string; // "HH:mm"
}

export interface PodAssistanceAcceptMeta {
    type: 'pod_assistance_accept';
    request_message_id: string;
    assistance_type: ActivePodAssistance;
}

export const ASSISTANCE_LABEL: Record<ActivePodAssistance, string> = {
    need_ride: 'a ride',
    need_companion: 'a companion',
};

function formatWhen(date: Date, time: string): string {
    const [h, m] = time.split(':').map(Number);
    const d = new Date(date);
    d.setHours(h || 0, m || 0, 0, 0);
    const dateLabel = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const timeLabel = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `${dateLabel} at ${timeLabel}`;
}

export async function requestPodAssistance(params: {
    assistanceType: ActivePodAssistance;
    eventId: string;
    eventTitle: string;
    eventDate: Date;
    eventTime: string;
    requesterName: string;
}): Promise<DirectChatMessage> {
    const conv = await api.get('/chat/group-channel') as any;
    const conversationId = conv.id as string;

    const content = `${params.requesterName} needs ${ASSISTANCE_LABEL[params.assistanceType]} for "${params.eventTitle}" — ${formatWhen(params.eventDate, params.eventTime)}. Can someone from the Pod help?`;
    const metadata: PodAssistanceRequestMeta = {
        type: 'pod_assistance_request',
        assistance_type: params.assistanceType,
        event_id: params.eventId,
        event_title: params.eventTitle,
        event_date: params.eventDate.toISOString(),
        event_time: params.eventTime,
    };

    try {
        return await api.post(`/chat/conversations/${conversationId}/messages`, {
            content,
            message_type: 'text',
            metadata,
        }) as any as DirectChatMessage;
    } catch (e) {
        logger.error('[podAssistance] requestPodAssistance failed:', e);
        throw e;
    }
}
