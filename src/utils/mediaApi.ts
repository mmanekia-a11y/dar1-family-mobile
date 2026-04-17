/**
 * Media API — handles evidence uploads and retrieval.
 */
import { apiRequest, getIsOnline, getAccessToken } from './apiClient';
import { logger } from './logger';

// ── Types ─────────────────────────────────────────────────

export interface EvidenceItem {
    id: string;
    incident_id: string;
    file_type: 'photo' | 'video' | 'audio' | string;
    filename: string;
    url?: string;
    metadata?: Record<string, any>;
    created_at: string;
}

// ── Fetch ─────────────────────────────────────────────────

/**
 * Fetch all evidence for an incident.
 */
export async function fetchEvidence(incidentId: string): Promise<EvidenceItem[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<EvidenceItem[]>(`/incidents/${incidentId}/evidence`);
        const data = (res as any)?.data ?? res;
        return Array.isArray(data) ? data : [];
    } catch (e) {
        logger.warn('Failed to fetch evidence:', e);
        return [];
    }
}

/**
 * Build an authenticated URL for downloading an evidence file.
 * The backend requires Bearer auth, so we append the token as a query param
 * so it can be opened directly in a browser/viewer.
 */
export async function getEvidenceFileUrl(evidenceId: string): Promise<string> {
    const token = await getAccessToken();
    const base = `https://mantle-backend.onrender.com/api/v1/evidence/${evidenceId}/file`;
    return token ? `${base}?token=${encodeURIComponent(token)}` : base;
}

export async function uploadMedia(
    incidentId: string,
    fileUri: string,
    filename: string,
    contentType: string
): Promise<string | null> {
    if (!getIsOnline()) {
        logger.warn('Cannot upload media while offline');
        return null;
    }

    try {
        const formData = new FormData();
        formData.append('file', {
            uri: fileUri,
            name: filename,
            type: contentType,
        } as any);

        const mediaType = contentType.startsWith('video') ? 'video' :
                contentType.startsWith('image') ? 'photo' : 'audio';
        
        formData.append('file_type', mediaType);

        // Can't use apiRequest easily for multipart/form-data, so we construct the fetch directly
        const { getAccessToken } = require('./apiClient');
        const token = await getAccessToken();

        const response = await fetch(`https://mantle-backend.onrender.com/api/v1/incidents/${incidentId}/evidence`, {
            method: 'POST',
            body: formData,
            headers: {
                ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
            },
        });

        if (!response.ok) {
            throw new Error(`Upload failed with status ${response.status}`);
        }

        const data = await response.json();
        const publicUrl = data.data?.url || data?.url;

        logger.info('Media uploaded:', publicUrl);
        return publicUrl || 'uploaded';
    } catch (error) {
        logger.error('Media upload failed:', error);
        return null;
    }
}

/**
 * Upload a photo captured from the camera.
 */
export async function uploadPhoto(incidentId: string, photoUri: string): Promise<string | null> {
    return uploadMedia(incidentId, photoUri, `photo-${Date.now()}.jpg`, 'image/jpeg');
}

/**
 * Upload a video recording.
 */
export async function uploadVideo(incidentId: string, videoUri: string): Promise<string | null> {
    return uploadMedia(incidentId, videoUri, `video-${Date.now()}.mp4`, 'video/mp4');
}

/**
 * Upload an audio recording.
 */
export async function uploadAudio(incidentId: string, audioUri: string): Promise<string | null> {
    return uploadMedia(incidentId, audioUri, `audio-${Date.now()}.m4a`, 'audio/m4a');
}
