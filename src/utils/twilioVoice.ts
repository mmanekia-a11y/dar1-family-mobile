/**
 * twilioVoice — wraps @twilio/voice-react-native-sdk.
 *
 * Flow:
 *   1. GET  /voice/token        → Twilio Capability Token
 *   2. POST /voice/browser-call → registers the call on the backend,
 *                                 returns { id: call_id } for recording/linking
 *   3. voice.connect()          → opens the Twilio PSTN call with recording
 *
 * Native prerequisites (requires a full native rebuild after pod install):
 *   iOS     : NSMicrophoneUsageDescription in Info.plist
 *   Android : RECORD_AUDIO in AndroidManifest + runtime permission
 */

import { Voice, Call } from '@twilio/voice-react-native-sdk';
import { PermissionsAndroid, Platform } from 'react-native';
import { API_BASE_URL, HEALTH_URL, getAccessToken } from './apiClient';
import { logger } from './logger';

async function ensureMicPermission(): Promise<void> {
    if (Platform.OS !== 'android') {
        logger.info('[TwilioVoice] mic permission: iOS — relying on Info.plist entitlement');
        return;
    }
    logger.info('[TwilioVoice] mic permission: requesting RECORD_AUDIO');
    const granted = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
        {
            title: 'Microphone Permission',
            message: 'Mantle needs microphone access to make calls.',
            buttonPositive: 'Allow',
        },
    );
    logger.info('[TwilioVoice] mic permission result:', granted);
    if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
        logger.error('[TwilioVoice] Microphone permission denied');
        throw new Error('Microphone permission denied');
    }
}

// Module-level instance — created once, reused across calls.
// NOTE: requires a native rebuild after pod install; the NativeEventEmitter
// inside Voice() will throw if the native module isn't linked yet.
const voice = new Voice();

// Voice-level error fires BEFORE a Call object exists — this catches token
// rejection, TwiML app misconfig, and signaling failures that cause
// voice.connect() to hang without resolving or rejecting.
voice.on(Voice.Event.Error, (err) =>
    logger.error('[TwilioVoice] Voice error (pre-call):', err),
);

// ── Helpers ────────────────────────────────────────────────────────────────

async function fetchVoiceToken(): Promise<string> {
    logger.info('[TwilioVoice] fetching voice token from', `${API_BASE_URL}/voice/token`);
    const jwt = await getAccessToken();
    logger.info('[TwilioVoice] jwt present:', !!jwt);
    const res = await fetch(`${API_BASE_URL}/voice/token`, {
        headers: { Authorization: `Bearer ${jwt}` },
    });
    logger.info('[TwilioVoice] /voice/token response status:', res.status);
    if (!res.ok) {
        logger.error(`[TwilioVoice] Token fetch failed: ${res.status}`);
        throw new Error(`[TwilioVoice] Token fetch failed: ${res.status}`);
    }
    const body = await res.json();
    logger.info('[TwilioVoice] /voice/token body keys:', Object.keys(body ?? {}));
    const token: string = body?.token ?? body?.capability_token;
    if (!token) {
        logger.error('[TwilioVoice] No token in response:', body);
        throw new Error('[TwilioVoice] No token in response');
    }
    logger.info('[TwilioVoice] voice token received (length):', token.length);
    // Decode JWT payload to verify grants (base64 middle segment)
    try {
        const seg = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(decodeURIComponent(Array.from(require('base-64').decode(seg) as string)
            .map((c: string) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
            .join('')));
        logger.info('[TwilioVoice] token grants:', JSON.stringify(payload?.grants));
        logger.info('[TwilioVoice] token identity:', payload?.sub ?? payload?.identity);
        logger.info('[TwilioVoice] token expires:', new Date((payload?.exp ?? 0) * 1000).toISOString());
    } catch {
        logger.warn('[TwilioVoice] could not decode token payload');
    }
    return token;
}

async function registerBackendCall(
    toNumber: string,
    incidentId?: string | null,
    sessionId?: string | null,
    callType?: string | null,
): Promise<string> {
    const payload = {
        to_number: toNumber,
        ...(incidentId ? { incident_id: incidentId } : {}),
        ...(sessionId  ? { session_id: sessionId }  : {}),
        ...(callType   ? { call_type: callType }    : {}),
    };
    logger.info('[TwilioVoice] POST /voice/browser-call payload:', payload);
    const jwt = await getAccessToken();
    const res = await fetch(`${API_BASE_URL}/voice/browser-call`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${jwt}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
    });
    logger.info('[TwilioVoice] /voice/browser-call response status:', res.status);
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        logger.error('[TwilioVoice] /voice/browser-call error body:', text);
        throw new Error(`[TwilioVoice] browser-call failed: ${res.status}`);
    }
    const body = await res.json();
    logger.info('[TwilioVoice] /voice/browser-call response body:', body);
    const callId: string = body?.id ?? body?.call_id;
    if (!callId) {
        logger.error('[TwilioVoice] No call_id in browser-call response:', body);
        throw new Error('[TwilioVoice] No call_id in browser-call response');
    }
    return callId;
}

// ── Public API ─────────────────────────────────────────────────────────────

export interface MakeVoiceCallOptions {
    toNumber: string;
    incidentId?: string | null;
    sessionId?: string | null;
    callType?: string | null;
}

/**
 * Place an outbound Twilio call from the device.
 * Returns the active Call object — callers can attach event listeners to it
 * (e.g. call.on('disconnected', ...) to update UI state).
 */
export async function makeVoiceCall({ toNumber, incidentId, sessionId, callType }: MakeVoiceCallOptions) {
    logger.info('[TwilioVoice] makeVoiceCall start — to:', toNumber, 'incidentId:', incidentId, 'sessionId:', sessionId, 'callType:', callType);

    // 0. Microphone permission (Android only — iOS uses Info.plist entitlement)
    await ensureMicPermission();

    // 1. SDK token
    const token = await fetchVoiceToken();

    // 2. Register on backend — creates the call record and enables recording
    const callId = await registerBackendCall(toNumber, incidentId, sessionId, callType);
    logger.info('[TwilioVoice] backend call registered, call_id:', callId);

    // 2b. Warm up the backend so Twilio's TwiML webhook doesn't hit a cold
    //     Render instance. Fire-and-forget — we don't block on the result.
    fetch(HEALTH_URL).catch((e) => logger.warn('[TwilioVoice] Backend warm-up ping failed:', e));

    // 3. Connect — race against a 15 s timeout so a hung native call surfaces
    //    as an error instead of disappearing silently.
    logger.info('[TwilioVoice] calling voice.connect() — To:', toNumber, 'call_id:', callId);
    try {
        const connectPromise = voice.connect(token, {
            params: { To: toNumber, call_id: callId, record: 'true' },
        });
        const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('[TwilioVoice] connect() timed out after 15 s')), 15_000),
        );
        const call = await Promise.race([connectPromise, timeoutPromise]);

        logger.info('[TwilioVoice] connect() returned, initial state:', (call as any).state ?? '(unknown)');

        call.on(Call.Event.Connected,      ()    => logger.info('[TwilioVoice] state → connected'));
        call.on(Call.Event.ConnectFailure, (err) => logger.error('[TwilioVoice] state → connectFailure:', err));
        call.on(Call.Event.Reconnecting,   (err) => logger.warn('[TwilioVoice] state → reconnecting:', err));
        call.on(Call.Event.Reconnected,    ()    => logger.info('[TwilioVoice] state → reconnected'));
        call.on(Call.Event.Disconnected,   (err) => {
            if (err) logger.warn('[TwilioVoice] state → disconnected with error:', err);
            else     logger.info('[TwilioVoice] state → disconnected (clean)');
        });
        call.on('error' as any,            (err: unknown) => logger.error('[TwilioVoice] call error:', err));

        return call;
    } catch (err) {
        logger.error('[TwilioVoice] voice.connect() threw:', err);
        throw err;
    }
}

/**
 * Expose the Voice instance for push-notification call acceptance
 * and event listener registration (e.g. voice.on('callInvite', ...)).
 */
export { voice };
