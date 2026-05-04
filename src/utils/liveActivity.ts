import { Platform } from 'react-native';
import NativeLiveActivity from '../specs/NativeLiveActivityModule';

const isAvailable =
    Platform.OS === 'ios' &&
    NativeLiveActivity != null;

if (Platform.OS === 'ios' && !isAvailable) {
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

/** Start a Live Activity. Shows a countdown when checkInEnabled, otherwise shows safeScore. */
export function startCheckInLiveActivity(
    dueAtMs: number,
    status: 'OK' | 'CHECK_IN_DUE' | 'ALERT',
    safeScore: number,
    checkInEnabled: boolean,
): void {
    if (!isAvailable) return;
    NativeLiveActivity?.startActivity(dueAtMs, urgencyFromStatus(status), safeScore, checkInEnabled);
}

/** Update the live activity state without restarting it. */
export function updateCheckInLiveActivity(
    dueAtMs: number,
    status: 'OK' | 'CHECK_IN_DUE' | 'ALERT',
    safeScore: number,
    checkInEnabled: boolean,
): void {
    if (!isAvailable) return;
    NativeLiveActivity?.updateActivity(dueAtMs, urgencyFromStatus(status), safeScore, checkInEnabled);
}

/** Dismiss the Live Activity immediately. */
export function endCheckInLiveActivity(): void {
    if (!isAvailable) return;
    NativeLiveActivity?.endActivity();
}

/**
 * Returns true (and clears the flag) if the lock screen widget check-in button was
 * tapped while the app was backgrounded. Call this on every foreground transition.
 */
export async function consumePendingWidgetCheckIn(): Promise<boolean> {
    if (!isAvailable) return false;
    return NativeLiveActivity?.consumePendingWidgetCheckIn() ?? false;
}
