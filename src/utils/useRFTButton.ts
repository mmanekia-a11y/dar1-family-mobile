/**
 * useRFTButton
 *
 * Full lifecycle hook for RFT hardware buttons. Supports two connection modes:
 *
 *   Sensyne (Classic BT HID)
 *     — Button sends a volume-up keypress over Classic Bluetooth.
 *     — Connection is inferred from activity (30s inactivity timer).
 *     — Works out of the box, no pairing needed beyond OS BT settings.
 *
 *   BLE (direct CoreBluetooth)
 *     — Call startBLEScan() to scan and auto-connect to an RFT BLE device.
 *     — True connect/disconnect events; works in background.
 *     — Multi-button fob: alertLevel 1 = assistance, 2 = crisis.
 *     — Requires RFT service + characteristic UUIDs (set in RFTButtonModule.swift).
 *
 * Press behaviour (same for both modes):
 *   !isPaired  → marks device as connected (first-press confirmation flow)
 *   isPaired   → calls onPairedPress(alertLevel)
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { NativeModules, NativeEventEmitter, Platform, PermissionsAndroid } from 'react-native';
import {
    getRFTEnabled,
    getRFTLastSeen,
    saveRFTLastSeen,
    clearRFTLastSeen,
    RFT_SESSION_MS,
} from './storage';

const { RFTButtonModule } = NativeModules;
const emitter = RFTButtonModule ? new NativeEventEmitter(RFTButtonModule) : null;

async function requestAndroidBLEPermissions(): Promise<boolean> {
    if (Platform.OS !== 'android') return true;

    // Android 12+ (API 31+) requires BLUETOOTH_SCAN and BLUETOOTH_CONNECT at runtime
    if (Platform.Version >= 31) {
        const results = await PermissionsAndroid.requestMultiple([
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
            PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        ]);
        const granted = Object.values(results).every(
            r => r === PermissionsAndroid.RESULTS.GRANTED
        );
        if (!granted) {
            console.warn('[RFTButton] ❌ BLE permissions denied on Android 12+', results);
        }
        return granted;
    }

    // Android < 12 needs ACCESS_FINE_LOCATION for BLE scanning
    const result = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
    );
    const granted = result === PermissionsAndroid.RESULTS.GRANTED;
    if (!granted) {
        console.warn('[RFTButton] ❌ Location permission denied (needed for BLE on Android < 12)');
    }
    return granted;
}

if (!RFTButtonModule) {
    console.warn('[RFTButton] ❌ Native module not found — rebuild required');
}

export interface RFTButtonState {
    isEnabled: boolean;
    isPaired: boolean;
    bleScanning: boolean;
    /** Toggle RFT on/off (called from Settings) */
    setEnabled: (v: boolean) => void;
    /** Start BLE scan to find and connect to an RFT BLE device */
    startBLEScan: () => void;
    /** Stop an in-progress BLE scan */
    stopBLEScan: () => void;
}

/**
 * onPairedPress(alertLevel) — called on confirmed button press.
 *   alertLevel: undefined = single-button (Sensyne or basic BLE)
 *               1 = low-level assistance (multi-button fob)
 *               2 = high-level crisis (multi-button fob)
 */
export function useRFTButton(
    onPairedPress: (alertLevel?: number) => void
): RFTButtonState {
    const [isEnabled, setIsEnabledState] = useState(false);
    const [isPaired, setIsPaired] = useState(false);
    const [bleScanning, setBleScanning] = useState(false);

    const isPairedRef = useRef(false);
    const isEnabledRef = useRef(false);
    const onPairedPressRef = useRef(onPairedPress);
    isPairedRef.current = isPaired;
    isEnabledRef.current = isEnabled;
    onPairedPressRef.current = onPairedPress;

    // Load persisted state on mount
    useEffect(() => {
        (async () => {
            const [enabled, lastSeen] = await Promise.all([getRFTEnabled(), getRFTLastSeen()]);
            const paired = !!lastSeen && Date.now() - lastSeen < RFT_SESSION_MS;
            console.log('[RFTButton] Init — enabled:', enabled, 'paired:', paired);
            setIsEnabledState(enabled);
            setIsPaired(paired);
        })();
    }, []);

    const handlePress = useCallback(({ source, alertLevel }: { source?: string; alertLevel?: number }) => {
        const isBLE = source === 'ble';

        // Sensyne (HID volume button) respects the demo toggle.
        // BLE is a direct hardware connection — always active when connected.
        if (!isBLE && !isEnabledRef.current) {
            console.log('[RFTButton] Sensyne press ignored — RFT demo not enabled');
            return;
        }

        if (!isPairedRef.current) {
            // First press on Sensyne confirms connection; BLE is already confirmed by connect event
            if (!isBLE) {
                console.log('[RFTButton] ✅ Sensyne connection confirmed by button press');
                setIsPaired(true);
                saveRFTLastSeen();
            }
            return;
        }

        console.log('[RFTButton] 🚨 Button press — source:', source, 'alertLevel:', alertLevel);
        saveRFTLastSeen();
        onPairedPressRef.current(alertLevel);
    }, []);

    const setEnabled = useCallback((v: boolean) => {
        setIsEnabledState(v);
        if (!v) {
            setIsPaired(false);
            clearRFTLastSeen();
        }
    }, []);

    const startBLEScan = useCallback(async () => {
        console.log('[RFTButton] Starting BLE scan');
        const granted = await requestAndroidBLEPermissions();
        if (!granted) return;
        RFTButtonModule?.startBLEScan?.();
    }, []);

    const stopBLEScan = useCallback(() => {
        console.log('[RFTButton] Stopping BLE scan');
        RFTButtonModule?.stopBLEScan?.();
    }, []);

    // Native event subscriptions
    useEffect(() => {
        if (!emitter) return;

        const subs = [
            emitter.addListener('onRFTButtonPress', handlePress),

            emitter.addListener('onRFTPairedChanged', ({
                paired, source, scanning, battery,
            }: { paired?: boolean; source: string; scanning?: boolean; battery?: number }) => {
                // Battery-only event — not a connection state change, ignore here
                if (battery !== undefined && paired === undefined && scanning === undefined) return;

                console.log('[RFTButton] 📡 Paired changed:', paired, 'source:', source, 'scanning:', scanning);

                if (source === 'ble') {
                    if (scanning !== undefined) setBleScanning(scanning);
                    if (paired) {
                        // BLE connected — mark paired and persist
                        setIsPaired(true);
                        saveRFTLastSeen();
                    }
                    // Do NOT set isPaired=false on BLE disconnect —
                    // native auto-reconnects so it's transient. Only unpairing
                    // (via disconnectBLE + clearRFTPairedDevice) should clear it.
                } else if (source === 'sensyne' && paired !== undefined) {
                    setIsPaired(paired);
                    if (!paired) clearRFTLastSeen();
                    else saveRFTLastSeen();
                }
            }),
        ];

        return () => subs.forEach(s => s.remove());
    }, [handlePress]);

    return { isEnabled, isPaired, bleScanning, setEnabled, startBLEScan, stopBLEScan };
}
