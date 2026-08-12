/**
 * Monitoring session lifecycle: start / check-in / end / telemetry
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiRequest, getIsOnline } from './apiClient';
import { logger } from './logger';

const SESSION_KEY = '@mantle_monitoring_session_id';

// ── Session Lifecycle ────────────────────────────────────

export interface StartSessionOptions {
    checkInIntervalSeconds?: number | null;
    facilityId?: string | null;
    location?: { lat: number; lng: number; accuracy_m?: number } | null;
    deviceInfo?: Record<string, any> | null;
    metadata?: Record<string, any>;
}

/**
 * Start a new monitoring session. Returns the session ID.
 */
export async function startMonitoringSession(
    checkInIntervalSeconds: number | null = null,
    metadata: Record<string, any> = {},
    options: StartSessionOptions = {},
): Promise<string | null> {
    if (!getIsOnline()) return null;
    try {
        const body: Record<string, any> = {
            check_in_interval_seconds: options.checkInIntervalSeconds ?? checkInIntervalSeconds,
            metadata: options.metadata ?? metadata,
        };
        if (options.facilityId) body.facility_id = options.facilityId;
        if (options.location) body.location = options.location;
        if (options.deviceInfo) body.device_info = options.deviceInfo;

        console.log('[Monitoring] POST /monitoring/sessions', body);
        const res = await apiRequest<{ id: string }>('/monitoring/sessions', {
            method: 'POST',
            body,
        });
        console.log('[Monitoring] Session start response:', JSON.stringify(res));
        const sessionId = (res as any)?.session?.id || (res as any)?.id || (res as any)?.data?.id || null;
        if (sessionId) {
            await AsyncStorage.setItem(SESSION_KEY, sessionId);
            logger.info('Monitoring session started:', sessionId);
            console.log('[Monitoring] Session ID saved to storage:', sessionId);
        } else {
            console.warn('[Monitoring] No valid session ID found in response. Full response:', JSON.stringify(res));
        }
        return sessionId;
    } catch (e) {
        console.error('[Monitoring] Failed to start monitoring session:', e);
        logger.warn('Failed to start monitoring session', e);
        return null;
    }
}

/**
 * Get the stored session ID (from the current shift).
 */
export async function getActiveSessionId(): Promise<string | null> {
    return AsyncStorage.getItem(SESSION_KEY);
}

/**
 * Clear a stale session ID from storage when the backend says it's no longer active.
 */
async function clearStaleSession(sessionId: string): Promise<void> {
    const stored = await AsyncStorage.getItem(SESSION_KEY);
    if (stored === sessionId) {
        await AsyncStorage.removeItem(SESSION_KEY);
        logger.warn('Cleared stale session from storage:', sessionId);
    }
}

/**
 * Record a check-in for the active session via the dedicated check-in endpoint.
 * This resets the backend's overdue timer.
 */
export async function checkInSession(sessionId: string): Promise<void> {
    if (!getIsOnline()) return;
    try {
        console.log('[Monitoring] POST /monitoring/sessions/' + sessionId + '/check-in');
        await apiRequest(`/monitoring/sessions/${sessionId}/check-in`, {
            method: 'POST',
        });
        logger.info('Check-in recorded:', sessionId);
    } catch (e: any) {
        if (e?.message?.includes('not active') || e?.status === 404) {
            await clearStaleSession(sessionId);
        }
        logger.warn('Check-in failed', e);
    }
}

/**
 * End the active monitoring session.
 */
export async function endMonitoringSession(
    sessionId: string,
    endReason: 'manual' | 'timeout' | 'panic' = 'manual',
): Promise<void> {
    if (!getIsOnline()) return;
    try {
        console.log('[Monitoring] POST /monitoring/sessions/' + sessionId + '/end', { endReason });
        await apiRequest(`/monitoring/sessions/${sessionId}/end`, {
            method: 'POST',
            body: { reason: endReason }, // EndSessionRequest uses 'reason', not 'end_reason'
        });
        console.log('[Monitoring] Session ended successfully:', sessionId);
        await AsyncStorage.removeItem(SESSION_KEY);
        logger.info('Monitoring session ended:', sessionId);
    } catch (e: any) {
        if (e?.message?.includes('not active') || e?.status === 404) {
            await clearStaleSession(sessionId);
            console.log('[Monitoring] Session already inactive, cleared stale state:', sessionId);
        } else {
            console.error('[Monitoring] Failed to end monitoring session:', sessionId, e);
            logger.warn('Failed to end monitoring session', e);
        }
    }
}

// ── Telemetry ────────────────────────────────────────────

type TelemetryEventType =
    | 'location'
    | 'battery'
    | 'connectivity'
    | 'speed'
    | 'heart_rate'
    | 'fall_detected'
    | 'audio_analysis'
    | 'custom';

export type SafeScoreBand = 'green' | 'amber' | 'red';

export interface LocationEventData {
    lat: number;
    lng: number;
    accuracy_m?: number;
}

export interface BatteryEventData {
    level_pct: number;
    charging: boolean;
    low_power_mode: boolean;
}

export interface ConnectivityEventData {
    effective_type: string | null;
    downlink_mbps?: number | null;
    rtt_ms?: number | null;
    wifi_rssi?: number | null;
}

export interface SpeedEventData {
    kmh: number;
}

export interface HeartRateEventData {
    bpm: number;
}

export interface FallDetectedEventData {
    location?: LocationEventData;
}

export interface AudioAnalysisEventData {
    sentiment: number;           // -1.0 to 1.0 (negative = distressed)
    tone: string;                // e.g. 'distressed', 'calm', 'neutral'
    keywords: string[];
    speech_detected: boolean;
    duration_s?: number | null;
}

export interface TelemetryResponse {
    accepted: number;
    escalated: boolean;
    incident_id?: string;
    incident_number?: string;
}

/**
 * Compute the safe score band from a 1-100 score (higher = safer).
 * green ≥70, amber ≥40, red <40
 */
export function safeScoreBand(score: number): SafeScoreBand {
    if (score >= 70) return 'green';
    if (score >= 40) return 'amber';
    return 'red';
}

/**
 * Post a telemetry event to the active session.
 * Pass safeScore (1-100, higher=safer) to include it as top-level fields
 * alongside the event — the backend stores and checks it directly.
 */
export async function postTelemetry(
    sessionId: string,
    eventType: TelemetryEventType,
    data: Record<string, any>,
    safeScore?: number,
): Promise<TelemetryResponse | null> {
    if (!getIsOnline()) return null;
    try {
        const body: Record<string, any> = {
            events: [{
                event_type: eventType,
                data,
                recorded_at: new Date().toISOString(),
            }],
        };
        if (safeScore != null) {
            body.safe_score = safeScore;
            body.safe_score_band = safeScoreBand(safeScore);
        }
        const res = await apiRequest<any>(`/monitoring/sessions/${sessionId}/telemetry`, {
            method: 'POST',
            body,
        });

        // On location events: ping the dedicated endpoint + keep user profile fresh
        if (eventType === 'location' && data.lat != null && data.lng != null) {
            pingLocation(data.lat, data.lng, data.accuracy_m).catch(() => { });
            updateUserLocation(data.lat, data.lng).catch(() => { });
        }

        console.log('[Monitoring] Telemetry post response:',body, JSON.stringify(res));

        return res.data || res || null;
    } catch (e: any) {
        if (e?.message?.includes('not active') || e?.status === 404) {
            await clearStaleSession(sessionId);
        }
        return null;
    }
}

// ── Location Batch Upload ─────────────────────────────────

interface LocationPoint {
    lat: number;
    lng: number;
    recorded_at: string;
    accuracy_m?: number;
    altitude_m?: number;
    speed_mps?: number;
    heading_deg?: number;
}

const _locationBuffer: LocationPoint[] = [];
let _batchTimer: ReturnType<typeof setInterval> | null = null;
const BATCH_FLUSH_INTERVAL_MS = 60_000;

/**
 * Queue a GPS fix for batch upload to /monitoring/location/batch.
 * The buffer auto-flushes every 60 s. Points are deduplicated server-side
 * (within 15 m / 30 s of the previous stored point).
 */
export function bufferLocationPoint(
    lat: number,
    lng: number,
    accuracy_m?: number,
    speed_mps?: number | null,
): void {
    _locationBuffer.push({
        lat,
        lng,
        ...(accuracy_m != null ? { accuracy_m: Math.round(accuracy_m) } : {}),
        ...(speed_mps != null ? { speed_mps } : {}),
        recorded_at: new Date().toISOString(),
    });
    if (_batchTimer === null) {
        _batchTimer = setInterval(flushLocationBatch, BATCH_FLUSH_INTERVAL_MS);
    }
}

/**
 * Immediately flush buffered location points to the server.
 * Returns the server's {stored, dropped} tally, or null on failure.
 * On failure the points are returned to the front of the buffer for retry.
 */
export async function flushLocationBatch(): Promise<{ stored: number; dropped: number } | null> {
    if (_locationBuffer.length === 0 || !getIsOnline()) return null;
    const points = _locationBuffer.splice(0);
    try {
        const res = await apiRequest<{ stored: number; dropped: number }>(
            '/monitoring/location/batch',
            { method: 'POST', body: { locations: points } },
        );
        logger.info('[Location] Batch upload:', (res as any)?.stored ?? '?', 'stored');
        return (res as any) ?? null;
    } catch (e) {
        // Re-queue points so they aren't lost; cap buffer to avoid unbounded growth
        _locationBuffer.unshift(...points.slice(0, 500 - _locationBuffer.length));
        logger.warn('[Location] Batch upload failed, buffered for retry', e);
        return null;
    }
}

// ── User Location ─────────────────────────────────────────

// Throttle: only PATCH /users/me once every 10 seconds (dispatch map visibility)
let _lastLocationPatchAt = 0;
const LOCATION_PATCH_INTERVAL_MS = 10_000;

/**
 * Ping location during active monitoring sessions via the telemetry event endpoint.
 * Falls back silently when no session is active or the device is offline.
 */
export async function pingLocation(lat: number, lng: number, accuracy_m?: number): Promise<void> {
    if (!getIsOnline()) return;
    const sessionId = await getActiveSessionId();
    if (!sessionId) return;
    try {
        await apiRequest(`/monitoring/sessions/${sessionId}/telemetry`, {
            method: 'POST',
            body: {
                events: [{ event_type: 'location', data: { lat, lng, accuracy_m: accuracy_m ?? 0 } }],
            },
        });
    } catch (e) {
        logger.warn('[Location] Location ping failed', e);
    }
}

/**
 * Update the authenticated user's last_location on their profile.
 * Throttled to 10s — keeps the dispatch map current without hammering the API.
 * Called regardless of whether a session is active.
 */
export async function updateUserLocation(lat: number, lng: number): Promise<void> {
    const now = Date.now();
    if (now - _lastLocationPatchAt < LOCATION_PATCH_INTERVAL_MS) return;
    _lastLocationPatchAt = now;

    if (!getIsOnline()) return;
    try {
        await apiRequest('/users/me', {
            method: 'PATCH',
            body: {
                last_location: {
                    lat,
                    lng,
                    updated_at: new Date().toISOString(),
                },
            },
        });
        logger.info('[Location] User profile location updated:', { lat, lng });
    } catch (e) {
        logger.warn('[Location] Failed to update user profile location', e);
    }
}


/**
 * Override the safety score for a session — allows the worker to correct a false positive.
 * override_score must be 1-100 (same safe score scale, higher = safer).
 */
export async function overrideSessionScore(
    sessionId: string,
    overrideScore: number,
    reason: string,
): Promise<void> {
    if (!getIsOnline()) return;
    try {
        await apiRequest(`/monitoring/sessions/${sessionId}/override`, {
            method: 'PATCH',
            body: { override_score: overrideScore, reason },
        });
        logger.info('[Monitoring] Score override submitted:', { sessionId, overrideScore, reason });
    } catch (e: any) {
        if (e?.message?.includes('not active') || e?.status === 404) {
            await clearStaleSession(sessionId);
        }
        logger.warn('[Monitoring] Failed to submit score override', e);
    }
}

// ── Escalation ───────────────────────────────────────────

export interface EscalateSessionOptions {
    /** Conversation context that explains why escalation is happening. */
    conversation?: Array<{ role: 'system' | 'worker'; content: string }>;
    /** Plain-text fallback when conversation is absent. */
    transcript?: string;
    /** Why the escalation was triggered, e.g. 'score_threshold'. */
    reason?: string;
    /** Override the detected emergency type. */
    emergency_type?: string | null;
}

/**
 * Explicitly escalate a monitoring session with context.
 * Workers can call this on their own session; commanders can call it on any session.
 * When called by the session owner the backend sets trigger_source to 'ai_detected'.
 */
export async function escalateSession(
    sessionId: string,
    opts: EscalateSessionOptions = {},
): Promise<{ incident_id?: string; incident_number?: string } | null> {
    if (!getIsOnline()) return null;
    try {
        const body: Record<string, any> = {};
        if (opts.conversation?.length) body.conversation = opts.conversation;
        if (opts.transcript) body.transcript = opts.transcript;
        if (opts.reason) body.reason = opts.reason;
        if (opts.emergency_type !== undefined) body.emergency_type = opts.emergency_type;

        const res = await apiRequest<any>(`/monitoring/sessions/${sessionId}/escalate`, {
            method: 'POST',
            body,
        });
        logger.info('[Monitoring] Session escalated:', sessionId);
        return res?.data ?? res ?? null;
    } catch (e: any) {
        if (e?.message?.includes('not active') || e?.status === 404) {
            await clearStaleSession(sessionId);
        }
        logger.warn('[Monitoring] Failed to escalate session', e);
        return null;
    }
}

/**
 * Fetch telemetry history for a session.
 * The backend might not implement this, so we handle 404/errors gracefully.
 */
export async function fetchTelemetry(sessionId: string): Promise<any[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<any[]>(`/monitoring/sessions/${sessionId}/telemetry`, {
            method: 'GET',
        });
        return Array.isArray(res) ? res : res?.data ? (Array.isArray(res.data) ? res.data : []) : [];
    } catch {
        return [];
    }
}
