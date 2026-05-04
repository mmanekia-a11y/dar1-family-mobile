/**
 * useWatchBridge
 *
 * React Native hook for two-way Apple Watch communication via WatchBridgeModule.
 *
 * Incoming events from watch:
 *   onUrgentHelp       — watch user pressed Urgent Help button
 *   onSafeModeChanged  — watch user toggled Safe Mode ({ active: boolean })
 *   onWatchCheckIn     — watch user pressed "I'm OK" during lone worker check-in
 *   onCancelSOS        — watch user declared a false alarm (cancels active/pending SOS)
 *
 * Outgoing (call these to push state to the watch):
 *   sendIncidentUpdate(payload) — push live incident info to watch screen
 *   sendSafeModeState(active)   — sync safe mode toggle state with watch
 *
 * Usage:
 *   const { sendIncidentUpdate, sendSafeModeState } = useWatchBridge({
 *     onUrgentHelp: () => triggerUrgentHelp(),
 *     onSafeModeChanged: ({ active }) => setSafeMode(active),
 *     onWatchCheckIn: () => confirmCheckIn(),
 *     onCancelSOS: () => cancelActiveIncident(),
 *   });
 */

import { useEffect, useCallback } from 'react';
import { NativeModules, NativeEventEmitter, Platform } from 'react-native';

export interface IncidentUpdate {
    status?: 'active' | 'resolved' | '';
    responderName?: string;
    responderETA?: string;
    incidentType?: string;
    safeModeActive?: boolean;
    safeScore?: number;
}

export interface WatchBridgeCallbacks {
    onUrgentHelp?: () => void;
    onSafeModeChanged?: (payload: { active: boolean }) => void;
    onWatchCheckIn?: () => void;
    onCancelSOS?: () => void;
}

const { WatchBridgeModule } = NativeModules;

// Only wire up on iOS — Android has no Watch companion
const isAvailable = Platform.OS === 'ios' && !!WatchBridgeModule;

let emitter: NativeEventEmitter | null = null;
if (isAvailable) {
    emitter = new NativeEventEmitter(WatchBridgeModule);
}

export function useWatchBridge(callbacks: WatchBridgeCallbacks = {}) {
    const { onUrgentHelp, onSafeModeChanged, onWatchCheckIn, onCancelSOS } = callbacks;

    useEffect(() => {
        if (!isAvailable || !emitter) return;

        const subs = [
            emitter.addListener('onUrgentHelp', () => {
                onUrgentHelp?.();
            }),
            emitter.addListener('onSafeModeChanged', (payload: { active: boolean }) => {
                onSafeModeChanged?.(payload);
            }),
            emitter.addListener('onWatchCheckIn', () => {
                onWatchCheckIn?.();
            }),
            emitter.addListener('onCancelSOS', () => {
                onCancelSOS?.();
            }),
        ];

        return () => {
            subs.forEach(sub => sub.remove());
        };
    }, [onUrgentHelp, onSafeModeChanged, onWatchCheckIn, onCancelSOS]);

    const sendIncidentUpdate = useCallback((payload: IncidentUpdate) => {
        if (!isAvailable) return;
        WatchBridgeModule.sendIncidentUpdate(payload);
    }, []);

    const sendSafeModeState = useCallback((active: boolean) => {
        if (!isAvailable) return;
        WatchBridgeModule.sendSafeModeState(active);
    }, []);

    return { sendIncidentUpdate, sendSafeModeState };
}
