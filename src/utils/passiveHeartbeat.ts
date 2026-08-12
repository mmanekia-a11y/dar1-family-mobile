import { apiRequest, getIsOnline } from './apiClient';
import { logger } from './logger';

export type HeartbeatLevel = 'info' | 'warning' | 'critical';

export interface PassiveEventPayload {
    level: HeartbeatLevel;
    safe_score?: number;
    telemetry?: {
        heart_rate?: number;
        spo2?: number;
        battery_level?: number;
        fall_detected?: boolean;
        lat?: number;
        lng?: number;
        speed_kmh?: number;
    };
}

let _heartbeatInterval: ReturnType<typeof setInterval> | null = null;
let _getPayload: (() => PassiveEventPayload) | null = null;

/**
 * Start sending passive heartbeat events every `intervalSeconds`.
 * Replaces any existing heartbeat loop. Used by B2C worker screens.
 */
export function startPassiveHeartbeat(
    getPayload: () => PassiveEventPayload,
    intervalSeconds: number = 30,
): void {
    stopPassiveHeartbeat();
    _getPayload = getPayload;
    _sendHeartbeat(); // send immediately on start
    _heartbeatInterval = setInterval(_sendHeartbeat, intervalSeconds * 1000);
}

export function stopPassiveHeartbeat(): void {
    if (_heartbeatInterval !== null) {
        clearInterval(_heartbeatInterval);
        _heartbeatInterval = null;
    }
    _getPayload = null;
}

async function _sendHeartbeat(): Promise<void> {
    if (!getIsOnline() || !_getPayload) return;
    try {
        const payload = _getPayload();
        await apiRequest('/passive/events', {
            method: 'POST',
            body: payload,
        });
    } catch (e) {
        logger.warn('[PassiveHeartbeat] Send failed', e);
    }
}
