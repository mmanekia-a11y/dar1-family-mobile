/**
 * Incident API — connects mobile app to backend using the real schema.
 */
import type { IncidentCategory, TimelineEntry, IncidentDetails } from '../types';
import { apiRequest, getIsOnline } from './apiClient';
import { loadIncidentHistory } from './storage';
import { generateIncidentId, getCurrentTimestamp } from './storage';
import { logger } from './logger';

// ── Backend Schema Types ─────────────────────────────────

/** Maps severity integer (1-5) to a display label */
export function severityLabel(severity: number | null | undefined): string {
    if (!severity) return 'Unknown';
    if (severity <= 1) return 'CRITICAL';
    if (severity === 2) return 'HIGH';
    if (severity === 3) return 'MEDIUM';
    if (severity === 4) return 'LOW';
    return 'MINIMAL';
}

export function severityColor(severity: number | null | undefined): string {
    const label = severityLabel(severity);
    if (label === 'CRITICAL') return '#dc2626';
    if (label === 'HIGH') return '#ef4444';
    if (label === 'MEDIUM') return '#f59e0b';
    if (label === 'LOW') return '#3b82f6';
    return '#64748b';
}

/** Real backend incident shape */
export interface BackendIncident {
    id: string;
    org_id: string;
    incident_number: string;
    status: string;                 // e.g. "active", "resolved"
    emergency_type: string;         // e.g. "medical", "fire", "security"
    trigger_source: string;         // e.g. "panic_button", "voice", "manual"
    severity: number | null;        // 1-5 integer
    facility_id?: string;
    sop_id?: string;
    commander_id?: string;
    initiated_by: string;
    location?: { lat: number; lng: number; address?: string };
    patient_info?: Record<string, any>;
    ai_assessment?: Record<string, any>;
    initiated_at: string;
    resolved_at?: string;
    resolved_by?: string;
    /** One-time severity score from the classify call. Null until classified. */
    incident_safe_score: number | null;
    /** Band for incident_safe_score: 'green' | 'amber' | 'red'. Null until classified. */
    incident_safe_score_band: string | null;
}

/** Maps backend emergency_type → mobile IncidentCategory */
export function mapBackendIncident(inc: BackendIncident): any {
    const typeMap: Record<string, string> = {
        medical: 'MEDICAL',
        workplace_violence: 'SECURITY',
        generic: 'SECURITY',
        other: 'SECURITY',
    };
    const category = typeMap[inc.emergency_type?.toLowerCase()] || 'SECURITY';

    return {
        id: inc.id,
        incident_number: inc.incident_number,
        category: category as IncidentCategory,
        emergency_type: inc.emergency_type,
        status: inc.status?.toLowerCase() === 'resolved' ? 'RESOLVED' : 'INCOMING',
        severity: inc.severity,
        severityLabel: severityLabel(inc.severity),
        severityColor: severityColor(inc.severity),
        reporterDescription: inc.ai_assessment?.summary || `${inc.emergency_type} emergency`,
        location: inc.location
            ? { latitude: inc.location.lat, longitude: inc.location.lng, address: inc.location.address }
            : undefined,
        timestamp: inc.initiated_at,
        trigger_source: inc.trigger_source,
        ai_assessment: inc.ai_assessment,
    };
}

// ── Fetch ────────────────────────────────────────────────

/**
 * Fetch active incidents the calling user is involved in (initiator or participant).
 * Uses /incidents/mine for startup recovery — returns only the user's own incidents.
 */
export async function fetchActiveIncidents(): Promise<BackendIncident[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<any>('/incidents/mine');
        const all: BackendIncident[] = Array.isArray(res) ? res : res?.data ? (Array.isArray(res.data) ? res.data : []) : [];
        return all.filter(i => !['resolved', 'cancelled'].includes(i.status?.toLowerCase()));
    } catch (error) {
        logger.warn('Failed to fetch active incidents', error);
        return [];
    }
}

/**
 * Fetch ALL incidents including resolved (org-scoped, flat list).
 */
export async function fetchAllIncidents(): Promise<BackendIncident[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<any>('/incidents');
        return Array.isArray(res) ? res : res?.data ? (Array.isArray(res.data) ? res.data : []) : [];
    } catch (error) {
        logger.warn('Failed to fetch all incidents', error);
        return [];
    }
}

// ── Create ───────────────────────────────────────────────

interface CreateIncidentRequest {
    emergency_type: string;
    trigger_source: string;
    location?: { lat: number; lng: number; address?: string };
    // Note: severity is NOT accepted by TriggerIncidentRequest — backend sets it via AI
}

/**
 * Create a new incident.
 */
export async function createIncident(data: CreateIncidentRequest): Promise<{ id: string, incident_number: string }> {
    if (getIsOnline()) {
        try {
            console.log('[IncidentAPI] POST /incidents', data);
            const res = await apiRequest<any>('/incidents', { method: 'POST', body: data });
            console.log('[IncidentAPI] POST /incidents response:', JSON.stringify(res));

            const incident = (res as any)?.incident || (res as any)?.data || res;
            const incidentId = (incident as any)?.id;
            const incidentNumber = (incident as any)?.incident_number;

            if (incidentId) {
                logger.info('Incident created on backend:', incidentId);
                return {
                    id: incidentId,
                    incident_number: incidentNumber || `INC-${incidentId.slice(0, 8)}`
                };
            }
            console.warn('[IncidentAPI] No incident ID in response:', JSON.stringify(res));
        } catch (error) {
            console.error('[IncidentAPI] Backend incident creation failed:', error);
            logger.warn('Backend incident creation failed, using local fallback');
        }
    }
    // Fallback: local ID
    const id = generateIncidentId();
    logger.info('Incident created locally:', id);
    return { id, incident_number: id };
}

// ── Timeline ─────────────────────────────────────────────

/**
 * Fetch messages from an incident thread.
 */
export async function fetchTimeline(incidentId: string, viewerIsResponder?: boolean): Promise<TimelineEntry[]> {    if (!getIsOnline()) return [];
    try {
      const res = await apiRequest<any[]>(`/incidents/${incidentId}/messages`);
      const messages: any[] = Array.isArray(res) ? res
        : Array.isArray((res as any)?.data) ? (res as any).data
        : [];

        return messages.map((m: any) => {
            const sType = (m.sender_type || '').toLowerCase();
            const mType = (m.message_type || '').toLowerCase();

            // sender_name can be a top-level field or nested under meta
            const senderName: string = m.sender_name || m.meta?.sender_name || '';

            const isAi        = sType === 'edge_ai'        || mType === 'ai_action' || mType === 'ai_advice';
            const isInitiator = sType === 'initiator' || sType === 'lone_worker';
            const isResponder = sType === 'responder';
            const isOperator  = sType === 'operator'  || sType === 'human';

            let senderDisplay: string;
            if (isAi)             senderDisplay = 'dar1';
            else if (isInitiator) senderDisplay = 'YOU';
            else if (isResponder) senderDisplay = `RESPONDER (${senderName || 'Responder'})`;
            else if (isOperator)  senderDisplay = senderName || 'DISPATCH CENTER';
            else                  senderDisplay = senderName || sType.toUpperCase() || 'SYSTEM';

            return {
                id: m.id,
                type: isAi
                    ? (mType === 'ai_action' ? 'AI_ACTION' : 'AI_ADVICE')
                    : 'HUMAN_MESSAGE',
                sender: senderDisplay,
                timestamp: new Date(m.created_at).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                }),
                content: m.content,
                badge: isAi ? (mType === 'ai_action' ? 'ACTION' : 'ADVICE') : undefined,
            } as TimelineEntry;
        });
    } catch (e) {
        logger.warn('fetchTimeline failed', e);
        return [];
    }
}

/**
 * Fetch composite incident details.
 */
export async function fetchIncidentDetail(incidentId: string): Promise<any> {
    if (!getIsOnline()) return null;
    try {
        const res = await apiRequest<any>(`/incidents/${incidentId}`);
        return res; // apiRequest already unwraps successResponse
    } catch (e) {
        logger.warn('[IncidentAPI] fetchIncidentDetail failed:', e);
        return null;
    }
}

/**
 * Post an AI-generated message (advice or action) to an incident thread.
 * Fire-and-forget — does not return a local entry, just syncs to backend.
 */
export async function addAIMessage(
    incidentId: string,
    content: string,
    messageType: 'ai_advice' | 'ai_action' = 'ai_advice',
    metadata?: Record<string, any>,
): Promise<void> {
    const isBackendId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(incidentId);
    if (!getIsOnline() || !isBackendId) return;
    try {
        await apiRequest(`/incidents/${incidentId}/messages`, {
            method: 'POST',
            body: {
                sender_type: 'edge_ai',
                message_type: messageType,
                content,
                ...(metadata ? { metadata } : {}),
            },
        });
        console.log(`[IncidentAPI] Posted AI message to incident ${incidentId}:`, { content, messageType, metadata });
    } catch (e) {
        logger.warn('Failed to post AI message to backend', e); 
        console.error('[addAIMessage] failed:', e);       
    }
}

/**
 * Post a message to an incident thread.
 */
// export async function addTimelineEntry(
//     incidentId: string,
//     content: string,
//     type: string = 'text',
//     senderType?: string,
// ): Promise<TimelineEntry> {
//     const localEntry: TimelineEntry = {
//         id: `local-${Date.now()}`,
//         type: 'USER_UPDATE',
//         sender: 'You',
//         timestamp: getCurrentTimestamp(),
//         content,
//         badge: 'TEXT',
//     };

//     if (getIsOnline()) {
//         try {
//             console.log('[IncidentAPI] POST /incidents/' + incidentId + '/messages', { content, type, senderType });
//             await apiRequest(`/incidents/${incidentId}/messages`, {
//                 method: 'POST',
//                 body: {
//                     message_type: type,
//                     content,
//                     ...(senderType ? { sender_type: senderType } : {}),
//                 },
//             });
//         } catch {
//             logger.warn('Failed to post message to backend');
//         }
//     }

//     return localEntry;
// }

export async function addTimelineEntry(
    incidentId: string,
    content: string,
    type: string = 'text',
    _senderType?: string,  // kept for call-site compat, backend infers from JWT
): Promise<TimelineEntry> {
    const localEntry: TimelineEntry = {
        id: `local-${Date.now()}`,
        type: 'HUMAN_MESSAGE',
        sender: 'YOU',
        timestamp: getCurrentTimestamp(),
        content,
    };

    const isBackendId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(incidentId);
    if (getIsOnline() && isBackendId) {
        try {
            await apiRequest(`/incidents/${incidentId}/messages`, {
                method: 'POST',
                body: {
                    message_type: type,  // e.g. 'text', 'audio_transcription'
                    content,
                    // sender_type is inferred by the backend from the JWT token
                },
            });
            console.log(`[IncidentAPI] Posted message to incident ${incidentId}:`, { content, type });
        } catch(e) {
            console.warn('[addTimelineEntry] failed:', e);
            logger.warn('Failed to post message to backend');

        }  
    }

    return localEntry;
}

// ── Status ───────────────────────────────────────────────

/**
 * Resolve an incident.
 */
export async function updateIncidentStatus(
    incidentId: string,
    status: string,
    resolution?: string,
    notes?: string,
): Promise<void> {
    if (getIsOnline()) {
        try {
            if (status === 'RESOLVED' || status === 'resolved') {
                console.log('[IncidentAPI] POST /incidents/' + incidentId + '/resolve');
                await apiRequest(`/incidents/${incidentId}/resolve`, {
                    method: 'POST',
                    body: { resolution_note: notes || resolution || 'Resolved' },
                });
            } else if (status === 'CANCELLED' || status === 'cancelled') {
                console.log('[IncidentAPI] POST /incidents/' + incidentId + '/cancel');
                await apiRequest(`/incidents/${incidentId}/cancel`, {
                    method: 'POST',
                    body: { cancellation_note: notes || 'Cancelled' },
                });
            }
            logger.info('Incident status updated on backend');
        } catch (e: any) {
            // If already resolved/cancelled, treat as a no-op — the end state is correct
            const msg: string = e?.message || '';
            if (msg.toLowerCase().includes('already resolved') || msg.toLowerCase().includes('already cancelled') || e?.status === 409 || e?.status === 422) {
                console.log('[IncidentAPI] Incident ' + incidentId + ' already in terminal state — treating as no-op:', msg);
                return; // success — desired state already reached
            }
            console.warn('[IncidentAPI] Failed to update incident status:', msg);
            logger.warn('Failed to update incident status on backend');
        }
    }
}

export async function cancelIncident(incidentId: string, note?: string): Promise<void> {
    return updateIncidentStatus(incidentId, 'CANCELLED', undefined, note);
}

/**
 * Worker closes their own incident via the dedicated worker-close endpoint.
 * Only the worker who initiated the incident may call this.
 */
export async function workerCloseIncident(incidentId: string, resolutionNote?: string): Promise<void> {
    if (!getIsOnline()) return;
    const isBackendId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(incidentId);
    if (!isBackendId) return;
    try {
        console.log('[IncidentAPI] POST /incidents/' + incidentId + '/close');
        await apiRequest(`/incidents/${incidentId}/close`, {
            method: 'POST',
            body: {reason: resolutionNote || 'Closed by worker' },
        });
        logger.info('Incident closed by worker:', incidentId);
    } catch (e: any) {
        const msg: string = e?.message || '';
        if (e?.status === 409 || e?.status === 422 || msg.toLowerCase().includes('already')) {
            console.log('[IncidentAPI] Incident already closed — treating as no-op');
            return;
        }
        console.warn('[IncidentAPI] workerCloseIncident failed:', msg);
    }
}

/**
 * Update the emergency type (category) of an existing incident.
 */
export async function updateIncidentType(incidentId: string, emergencyType: string): Promise<void> {
    if (!getIsOnline()) return;
    try {
        await apiRequest(`/incidents/${incidentId}`, {
            method: 'PATCH',
            body: { emergency_type: emergencyType },
        });
        logger.info('Incident type updated:', emergencyType);
    } catch (e) {
        console.warn('[IncidentAPI] Failed to update incident type:', e);
    }
}

/**
 * Acknowledge an incident — signals the backend to stop escalation outreach.
 * Must be called as soon as the worker sees and confirms the active incident.
 */
export async function acknowledgeIncident(incidentId: string): Promise<void> {
    if (!getIsOnline()) return;
    try {
        await apiRequest(`/incidents/${incidentId}/acknowledge`, { method: 'POST' });
        logger.info('[Incident] Acknowledged:', incidentId);
    } catch (e) {
        logger.warn('[Incident] Failed to acknowledge incident', e);
    }
}

export async function assignIncident(_incidentId: string): Promise<void> {
    // No direct assign endpoint — handled via participant join
}

// ── Dispatch Response ────────────────────────────────────

/**
 * Respond to a dispatch notification (accept or decline).
 *
 * Fetches the incident detail to resolve the current user's participant_id,
 * then calls POST /incidents/{id}/dispatch/{participant_id}/respond.
 *
 * Falls back to using userId directly as participant_id if the participant
 * record can't be found (some backend versions use user IDs here).
 */
export async function respondToDispatch(
    incidentId: string,
    userId: string,
    decision: 'accepted' | 'rejected',
    etaSeconds?: number,
): Promise<void> {
    if (!getIsOnline()) return;
    try {
        // Resolve the Participant record's UUID from the incident detail.
        // The dispatch endpoint requires the Participant.id, not the User.id.
        const detail = await fetchIncidentDetail(incidentId);
        const participants: any[] = detail?.participants ?? detail?.data?.participants ?? [];
        const participant = participants.find((p: any) => p.user_id === userId);
        if (!participant) {
            logger.warn('[Dispatch] Could not find participant record for user', userId, '— aborting dispatch response');
            return;
        }
        const participantId = participant.id;

        await apiRequest(`/incidents/${incidentId}/dispatch/${participantId}/respond`, {
            method: 'POST',
            body: {
                decision,
                ...(etaSeconds != null ? { eta_seconds: etaSeconds } : {}),
            },
        });
        logger.info(`[Dispatch] Responded ${decision} to incident ${incidentId}`);
    } catch (e) {
        logger.warn('[Dispatch] Failed to respond to dispatch', e);
    }
}

export async function fetchIncidentHistory(): Promise<IncidentDetails[]> {
    const all = await fetchAllIncidents();
    if (all.length > 0) {
        return all.map(i => ({
            id: i.id,
            category: (mapBackendIncident(i).category || 'SECURITY') as IncidentCategory,
            description: i.ai_assessment?.summary || `${i.emergency_type} emergency`,
            timestamp: i.initiated_at,
            status: i.status?.toLowerCase() === 'resolved' ? 'resolved' : 'active',
            media: [],
        }));
    }
    return loadIncidentHistory();
}
