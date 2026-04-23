/**
 * SOS Two-Step Flow
 *
 * Step 1 — triggerSOS:
 *   POST /assist/sos — creates an unclassified incident immediately and links any
 *   active Safe Mode session. Call this the instant the worker taps SOS.
 *
 * Step 2 — classifyIncident:
 *   POST /incidents/{id}/classify — updates the incident type, assigns the matching
 *   SOP, and starts the agent. Call this after the worker has provided context
 *   (category selection, free text, or audio).
 */

import { apiRequest, getIsOnline, getAccessToken } from './apiClient';
import { logger } from './logger';

export interface SOSResult {
    incident_id: string;
    incident_number: string;
    message?: string;
}

export interface ConversationMessage {
    role: 'system' | 'worker';
    content: string;
}

export interface ClassifyResult {
    classification: string;
    confidence: number;
    emergency_type: string;
    sop_started: boolean;
    safe_score: number | null;
    safe_score_band: string | null;
    message_to_worker: string | null;
}

export interface ClassifyOptions {
    /** One of the option strings from the UI, e.g. 'workplace_violence', 'medical', 'other' */
    selectedOptions?: string[];
    textDescription?: string;
    /** Client-side speech-recognition transcript — bypasses Whisper on the backend */
    audioTranscript?: string;
    /** On-device classifier hint — bypasses server keyword/LLM classifier when present */
    clientClassification?: string;
    currentRiskScore?: number;
    sessionId?: string;
    /** Raw audio file URI — transcribed by Whisper when audioTranscript is absent */
    audioUri?: string;
    /**
     * Conversation context from the AI triage flow.
     * When provided, the backend ignores client_classification and current_risk_score.
     */
    conversation?: ConversationMessage[];
}

/**
 * Step 1: Create an unclassified incident immediately.
 * Returns null on network failure — caller should fall back to POST /incidents.
 */
export async function triggerSOS(
    sessionId?: string | null,
    location?: { lat: number; lng: number } | null,
): Promise<SOSResult | null> {
    if (!getIsOnline()) return null;
    try {
        const body: Record<string, any> = {};
        if (sessionId) body.session_id = sessionId;
        if (location) body.location = location;

        const res = await apiRequest<any>('/assist/sos', { method: 'POST', body }) as any;
        const data = res?.data ?? res;
        const incidentId = data?.incident_id;
        const incidentNumber = data?.incident_number;

        if (!incidentId) {
            logger.warn('[SOS] triggerSOS: no incident_id in response', data);
            return null;
        }

        logger.info('[SOS] Unclassified incident created:', incidentId);
        return { incident_id: incidentId, incident_number: incidentNumber ?? incidentId, message: data?.message };
    } catch (e) {
        logger.warn('[SOS] triggerSOS failed:', e);
        return null;
    }
}

/**
 * Step 2: Classify the incident after the worker provides context.
 * Sends multipart/form-data so an audio file or conversation can be included.
 *
 * When opts.conversation is provided the backend ignores client_classification
 * and current_risk_score — those fields are omitted automatically.
 */
export async function classifyIncident(
    incidentId: string,
    opts: ClassifyOptions,
): Promise<ClassifyResult | null> {
    if (!getIsOnline()) return null;
    try {
        const hasConversation = opts.conversation && opts.conversation.length > 0;

        if (opts.audioUri || hasConversation) {
            // Multipart — needed when an audio clip or conversation is attached
            const formData = new FormData();

            if (hasConversation) {
                formData.append('conversation', JSON.stringify(opts.conversation));
            } else {
                // Only send these when conversation is absent
                if (opts.selectedOptions?.length) {
                    formData.append('selected_options', JSON.stringify(opts.selectedOptions));
                }
                if (opts.textDescription) formData.append('text_description', opts.textDescription);
                if (opts.audioTranscript) formData.append('audio_transcript', opts.audioTranscript);
                if (opts.clientClassification) formData.append('client_classification', opts.clientClassification);
                if (opts.currentRiskScore != null) formData.append('current_risk_score', String(opts.currentRiskScore));
            }

            if (opts.sessionId) formData.append('session_id', opts.sessionId);
            if (opts.audioUri) {
                formData.append('audio', { uri: opts.audioUri, name: 'classification.m4a', type: 'audio/m4a' } as any);
            }

            const token = await getAccessToken();
            const res = await fetch(
                `https://mantle-backend.onrender.com/api/v1/incidents/${incidentId}/classify`,
                {
                    method: 'POST',
                    body: formData,
                    headers: token ? { Authorization: `Bearer ${token}` } : {},
                }
            );
            if (!res.ok) {
                logger.warn('[SOS] classifyIncident returned', res.status);
                return null;
            }
            const json = await res.json();
            logger.info('[SOS] Incident classified:', incidentId);
            return (json?.data ?? json) as ClassifyResult;
        } else {
            // JSON body when no audio file and no conversation
            const body: Record<string, any> = {};
            if (opts.selectedOptions?.length) body.selected_options = opts.selectedOptions;
            if (opts.textDescription) body.text_description = opts.textDescription;
            if (opts.audioTranscript) body.audio_transcript = opts.audioTranscript;
            if (opts.clientClassification) body.client_classification = opts.clientClassification;
            if (opts.currentRiskScore != null) body.current_risk_score = opts.currentRiskScore;
            if (opts.sessionId) body.session_id = opts.sessionId;

            const res = await apiRequest<any>(`/incidents/${incidentId}/classify`, { method: 'POST', body });
            logger.info('[SOS] Incident classified:', incidentId, opts.clientClassification ?? opts.selectedOptions);
            return (res?.data ?? res) as ClassifyResult;
        }
    } catch (e) {
        logger.warn('[SOS] classifyIncident failed:', e);
        return null;
    }
}
