import { Platform } from 'react-native';
import NativeLiveActivity from '../specs/NativeLiveActivityModule';
import notifee, {
    AndroidCategory,
    AndroidImportance,
    AndroidVisibility,
} from '@notifee/react-native';

// ── iOS Live Activity ────────────────────────────────────────────────────────

const isIOSAvailable =
    Platform.OS === 'ios' &&
    NativeLiveActivity != null;

if (Platform.OS === 'ios' && !isIOSAvailable) {
    console.warn(
        '[LiveActivity] Native bridge incomplete — LiveActivityModule or its methods are missing. ' +
        'Open Xcode, add LiveActivityModule.m to the Mantle target Sources, then rebuild.'
    );
}

function urgencyFromStatus(status: 'OK' | 'CHECK_IN_DUE' | 'ALERT'): string {
    if (status === 'ALERT') return 'red';
    if (status === 'CHECK_IN_DUE') return 'orange';
    return 'amber';
}

// ── Android persistent notification (Live Activity equivalent) ───────────────

const ANDROID_CHANNEL_ID = 'shift_status';
const ANDROID_NOTIFICATION_ID = 'shift_live_status';

async function ensureAndroidChannel() {
    await notifee.createChannel({
        id: ANDROID_CHANNEL_ID,
        name: 'Shift Status',
        importance: AndroidImportance.LOW,   // LOW = no sound/vibration, stays pinned
        visibility: AndroidVisibility.PUBLIC,
        vibration: false,
    });
}

function urgencyColor(status: 'OK' | 'CHECK_IN_DUE' | 'ALERT'): string {
    if (status === 'ALERT') return '#ef4444';
    if (status === 'CHECK_IN_DUE') return '#f97316';
    return '#f59e0b';
}

async function showAndroidShiftNotification(
    dueAtMs: number,
    status: 'OK' | 'CHECK_IN_DUE' | 'ALERT',
    safeScore: number,
    checkInEnabled: boolean,
): Promise<void> {
    await ensureAndroidChannel();

    let title: string;
    let body: string;

    if (checkInEnabled && dueAtMs > 0) {
        const dueTime = new Date(dueAtMs).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
        });
        title = status === 'ALERT' ? '🚨 Alert Active' :
                status === 'CHECK_IN_DUE' ? '⚠️ Check-in Due' :
                'Safe Mode Active';
        body = `Next check-in due at ${dueTime}`;
    } else {
        title = 'Safe Mode Active';
        body = `Safe score: ${safeScore}`;
    }

    await notifee.displayNotification({
        id: ANDROID_NOTIFICATION_ID,
        title,
        body,
        android: {
            channelId: ANDROID_CHANNEL_ID,
            category: AndroidCategory.SERVICE,
            ongoing: true,
            asForegroundService: false,
            importance: AndroidImportance.LOW,
            visibility: AndroidVisibility.PUBLIC,
            smallIcon: 'ic_launcher',
            color: urgencyColor(status),
            pressAction: { id: 'default' },
            ...(checkInEnabled && dueAtMs > 0 ? {
                showTimestamp: true,
                timestamp: dueAtMs,
                showChronometer: true,
                chronometerDirection: 'down',
            } : {}),
        },
    });
}

// ── Public API (works on both platforms) ────────────────────────────────────

/** Start a Live Activity (iOS) or persistent shift notification (Android).
 *  Shows a countdown when checkInEnabled, otherwise shows safeScore. */
export function startCheckInLiveActivity(
    dueAtMs: number,
    status: 'OK' | 'CHECK_IN_DUE' | 'ALERT',
    safeScore: number,
    checkInEnabled: boolean,
): void {
    if (Platform.OS === 'ios') {
        if (!isIOSAvailable) return;
        NativeLiveActivity?.startActivity(dueAtMs, urgencyFromStatus(status), safeScore, checkInEnabled);
    } else {
        showAndroidShiftNotification(dueAtMs, status, safeScore, checkInEnabled).catch(
            e => console.warn('[LiveActivity] Android start failed', e)
        );
    }
}

/** Update the Live Activity / Android notification without restarting it. */
export function updateCheckInLiveActivity(
    dueAtMs: number,
    status: 'OK' | 'CHECK_IN_DUE' | 'ALERT',
    safeScore: number,
    checkInEnabled: boolean,
): void {
    if (Platform.OS === 'ios') {
        if (!isIOSAvailable) return;
        NativeLiveActivity?.updateActivity(dueAtMs, urgencyFromStatus(status), safeScore, checkInEnabled);
    } else {
        showAndroidShiftNotification(dueAtMs, status, safeScore, checkInEnabled).catch(
            e => console.warn('[LiveActivity] Android update failed', e)
        );
    }
}

/** Dismiss the Live Activity / Android notification immediately. */
export function endCheckInLiveActivity(): void {
    if (Platform.OS === 'ios') {
        if (!isIOSAvailable) return;
        NativeLiveActivity?.endActivity();
    } else {
        notifee.cancelNotification(ANDROID_NOTIFICATION_ID).catch(
            e => console.warn('[LiveActivity] Android cancel failed', e)
        );
    }
}

/**
 * Returns true (and clears the flag) if the iOS lock screen widget check-in button
 * was tapped while the app was backgrounded. Always false on Android (no widget).
 */
export async function consumePendingWidgetCheckIn(): Promise<boolean> {
    if (!isIOSAvailable) return false;
    return NativeLiveActivity?.consumePendingWidgetCheckIn() ?? false;
}
