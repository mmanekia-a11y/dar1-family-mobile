/**
 * 911 Capture Loop
 *
 * After a 911 call is initiated, runs for `duration_seconds` to:
 *   1. Send GPS location via WS `location` messages every `location_interval_seconds`
 *   2. Send device status via WS `telemetry` messages every `telemetry_interval_seconds`
 *
 * Audio is recorded server-side by Twilio — no client-side audio capture here.
 */

import Geolocation from '@react-native-community/geolocation';
import NetInfo from '@react-native-community/netinfo';
import DeviceInfo from 'react-native-device-info';
import { getIsOnline } from './apiClient';
import { logger } from './logger';
import type { CaptureConfig } from './emergencyCall';

interface LatLng { lat: number; lng: number; accuracy?: number }

function getCurrentPosition(): Promise<LatLng | null> {
    return new Promise(resolve => {
        Geolocation.getCurrentPosition(
            pos => resolve({
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy ?? undefined,
            }),
            () => resolve(null),
            { timeout: 4000, enableHighAccuracy: true },
        );
    });
}

function sendWS(ws: WebSocket, payload: object): void {
    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
    }
}

/**
 * Run the 911 capture loop — WS location + telemetry only.
 *
 * @param incidentId  The incident created/returned by POST /emergency/911
 * @param config      Timing config from the backend capture_config block
 * @param wsToken     JWT token for the incident WebSocket connection
 */
export async function run911CaptureLoop(
    incidentId: string,
    config: CaptureConfig,
    wsToken: string,
): Promise<void> {
    if (!getIsOnline()) {
        logger.warn('[911Capture] Offline — capture loop skipped');
        return;
    }

    const { duration_seconds, location_interval_seconds, telemetry_interval_seconds } = config;

    logger.info('[911Capture] Starting capture loop', config);

    // ── WebSocket ────────────────────────────────────────────────────────────
    const ws = new WebSocket(
        `wss://mantle-backend.onrender.com/api/v1/incidents/${incidentId}/ws?token=${wsToken}`
    );

    await new Promise<void>(resolve => {
        ws.onopen = () => resolve();
        setTimeout(resolve, 3000); // proceed even if WS is slow to open
    });

    const endTime = Date.now() + duration_seconds * 1000;

    // ── Location interval ────────────────────────────────────────────────────
    const locationTimer = setInterval(async () => {
        if (Date.now() >= endTime) return;
        const pos = await getCurrentPosition();
        if (pos) {
            sendWS(ws, { type: 'location', lat: pos.lat, lng: pos.lng, accuracy_m: pos.accuracy ?? 0 });
        }
    }, location_interval_seconds * 1000);

    // ── Telemetry interval ───────────────────────────────────────────────────
    const telemetryTimer = setInterval(async () => {
        if (Date.now() >= endTime) return;
        const [pos, batteryLevel, netState] = await Promise.all([
            getCurrentPosition(),
            DeviceInfo.getBatteryLevel(),   // 0.0–1.0, or -1 if unavailable
            NetInfo.fetch(),
        ]);
        sendWS(ws, {
            type: 'telemetry',
            event_type: 'device_status',
            data: {
                lat: pos?.lat ?? null,
                lng: pos?.lng ?? null,
                battery_level: batteryLevel >= 0 ? Math.round(batteryLevel * 100) : null,
                network_type: netState.type ?? null,
            },
        });
    }, telemetry_interval_seconds * 1000);

    // ── Wait for the capture window to expire ────────────────────────────────
    await new Promise<void>(resolve => setTimeout(resolve, duration_seconds * 1000));

    clearInterval(locationTimer);
    clearInterval(telemetryTimer);
    ws.close(1000, '911_capture_complete');
    logger.info('[911Capture] Capture loop complete');
}
