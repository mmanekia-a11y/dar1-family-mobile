/**
 * call911 — notify the backend, which uses Twilio to place and record the call.
 *
 * The backend endpoint POST /emergency/911 is expected to:
 *   1. Use Twilio Programmable Voice to call the target number
 *   2. Enable call recording (record=True on the Twilio call)
 *   3. Notify the incident commander
 *   4. Create/link an incident record
 *   5. Return { call_sid, incident_id, incident_number, commander_notified }
 *
 * If the backend Twilio call fails or the device is offline, we fall back to
 * opening the native dialer so the user is never left without a way to call.
 */

import { Linking } from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import { Call } from '@twilio/voice-react-native-sdk';
import { apiRequest, getIsOnline } from './apiClient';
import { getActiveSessionId } from './monitoringService';
import { logger } from './logger';
import { makeVoiceCall } from './twilioVoice';

// Fallback number used when Twilio / backend are unavailable.
const FALLBACK_NUMBER =  '+15125360732';

/** Timing/count config returned by the backend for the post-911 capture window. */
export interface CaptureConfig {
    duration_seconds: number;
    audio_clip_seconds: number;
    audio_clips_count: number;
    location_interval_seconds: number;
    telemetry_interval_seconds: number;
}

const DEFAULT_CAPTURE_CONFIG: CaptureConfig = {
    duration_seconds: 30,
    audio_clip_seconds: 5,
    audio_clips_count: 6,
    location_interval_seconds: 5,
    telemetry_interval_seconds: 5,
};

export interface Call911Result {
    /** Twilio Call SID — present when the call was placed via Twilio. */
    callSid?: string;
    /** Incident ID created or linked by the backend, if available. */
    incidentId?: string;
    incidentNumber?: string;
    commanderNotified: boolean;
    /** How the call was actually placed. */
    method: 'twilio' | 'native_dialer' | 'offline';
    /** Capture config from the backend — drives the post-911 recording/telemetry loop. */
    captureConfig: CaptureConfig;
    /** Live Call object — only present when placed via the Voice SDK (not backend Twilio). */
    call?: Call;
}

/**
 * Get current GPS coords with a short timeout.
 * Returns null silently — never blocks the emergency call.
 */
function getCurrentLocation(): Promise<{ lat: number; lng: number } | null> {
    return new Promise(resolve => {
        Geolocation.getCurrentPosition(
            pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
            () => resolve(null),
            { timeout: 3000, enableHighAccuracy: false },
        );
    });
}

/**
 * Request the backend to place a Twilio call to the emergency number.
 * Falls back to the native dialer if the backend call fails.
 */
export async function call911(sessionId?: string | null): Promise<Call911Result> {
    const result: Call911Result = { commanderNotified: false, method: 'offline', captureConfig: DEFAULT_CAPTURE_CONFIG };

    const sid = sessionId ?? (await getActiveSessionId());

    if (getIsOnline()) {
        try {
            const location = await getCurrentLocation();

            const res = await apiRequest<any>('/emergency/911', {
                method: 'POST',
                body: {
                    session_id: sid ?? undefined,
                    location: location ?? undefined,
                    call_started_at: new Date().toISOString(),
                },
            }) as any;

            const data = res?.data ?? res;
            result.callSid = data?.call_sid;
            result.incidentId = data?.incident_id;
            result.incidentNumber = data?.incident_number;
            result.commanderNotified = data?.commander_notified ?? false;
            result.method = data?.call_sid ? 'twilio' : 'native_dialer';
            // Merge backend capture_config over defaults — backend may partially override
            if (data?.capture_config) {
                result.captureConfig = { ...DEFAULT_CAPTURE_CONFIG, ...data.capture_config };
            }

            logger.info('[911] Backend response:', result);

            // If Twilio handled the call, we're done — no native dialer needed.
            if (result.method === 'twilio') {
                return result;
            }
        } catch (e) {
            logger.warn('[911] Backend call failed, falling back to native dialer:', e);
        }
    }

    // Fallback 1: try the Twilio Voice SDK so the call stays in-app.
    try {
        const call = await makeVoiceCall({
            toNumber: FALLBACK_NUMBER,
            incidentId: result.incidentId ?? null,
            sessionId: sid ?? null,
            callType: '911',
        });
        result.method = 'twilio';
        result.call = call;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        result.callSid = typeof (call as any).getSid === 'function' ? (call as any).getSid() : undefined;
        logger.info('[911] Voice SDK call connected, sid:', result.callSid);
        return result;
    } catch (sdkErr) {
        logger.warn('[911] Voice SDK failed, falling back to native dialer:', sdkErr);
    }

    // Fallback 2: open the native phone dialer.
    result.method = 'native_dialer';
    await Linking.openURL(`tel:${FALLBACK_NUMBER}`).catch(() => {
        logger.warn('[911] Failed to open native dialer');
    });

    return result;
}
