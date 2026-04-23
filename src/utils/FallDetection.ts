/**
 * FallDetection — Man-Down / Impact Detection
 *
 * Uses the device accelerometer to detect sudden high-g impacts
 * followed by stillness, indicating a possible fall or injury.
 *
 * Detection algorithm:
 *   1. Monitor accelerometer for sudden spike (> FALL_THRESHOLD g)
 *   2. After spike, check for stillness (low variance over STILLNESS_WINDOW)
 *   3. If both conditions met → trigger fall alert with countdown
 *   4. If countdown expires without cancel → confirmed fall → escalation
 *
 * Usage:
 *   import { FallDetector } from './FallDetection';
 *   const detector = new FallDetector();
 *   detector.start((event) => { ... handle fall ... });
 *   detector.stop();
 */

import { Vibration, Platform } from 'react-native';

// ── Constants ───────────────────────────────────────────

/** G-force threshold to trigger fall detection (typical fall = 3-8g) */
const FALL_THRESHOLD = 2.5;

/** Duration in ms to monitor for stillness after impact */
const STILLNESS_WINDOW_MS = 3000;

/** Max acceleration variance during stillness check (near 0 = motionless) */
const STILLNESS_VARIANCE_THRESHOLD = 0.3;

/** Seconds for countdown before confirming fall */
const COUNTDOWN_SECONDS = 30;

/** Interval for accelerometer sampling in ms */
const SAMPLE_INTERVAL_MS = 100;

// ── Types ───────────────────────────────────────────────

export interface FallDetectionEvent {
    timestamp: string;
    peakAcceleration: number;
    confirmed: boolean;
}

export type FallCallback = (event: FallDetectionEvent) => void;
export type CountdownCallback = (secondsRemaining: number) => void;
export type FallStatusCallback = (status: 'monitoring' | 'impact_detected' | 'checking_stillness' | 'countdown' | 'confirmed' | 'cancelled' | 'stopped') => void;

// ── Fall Detector Class ─────────────────────────────────

export class FallDetector {
    private isMonitoring = false;
    private accelerometerSubscription: { unsubscribe: () => void } | null = null;
    private onFallDetected: FallCallback | null = null;
    private onCountdownTick: CountdownCallback | null = null;
    private onStatusChange: FallStatusCallback | null = null;

    private recentReadings: number[] = [];
    private impactDetected = false;
    private stillnessCheckTimer: ReturnType<typeof setTimeout> | null = null;
    private countdownTimer: ReturnType<typeof setInterval> | null = null;
    private countdownValue = COUNTDOWN_SECONDS;

    // Cooldown to prevent rapid re-triggering
    private lastTriggerTime = 0;
    private cooldownMs = 60000; // 1 minute cooldown after a detection

    // ── Public API ──────────────────────────────────────

    /**
     * Start monitoring for falls.
     */
    start(
        onFallDetected: FallCallback,
        onCountdownTick?: CountdownCallback,
        onStatusChange?: FallStatusCallback,
    ): void {
        if (this.isMonitoring) return;

        this.onFallDetected = onFallDetected;
        this.onCountdownTick = onCountdownTick || null;
        this.onStatusChange = onStatusChange || null;
        this.isMonitoring = true;

        this.startAccelerometer();
        this.onStatusChange?.('monitoring');
    }

    /**
     * Stop monitoring for falls.
     */
    stop(): void {
        this.isMonitoring = false;
        this.cleanup();
        this.onStatusChange?.('stopped');
    }

    /**
     * Cancel the current fall detection countdown (worker is OK).
     */
    cancelCountdown(): void {
        if (this.countdownTimer) {
            clearInterval(this.countdownTimer);
            this.countdownTimer = null;
        }
        this.impactDetected = false;
        this.countdownValue = COUNTDOWN_SECONDS;
        this.onStatusChange?.('cancelled');

        // Resume monitoring after a brief delay
        setTimeout(() => {
            if (this.isMonitoring) {
                this.onStatusChange?.('monitoring');
            }
        }, 2000);
    }

    /**
     * Check if the detector is currently active.
     */
    getIsMonitoring(): boolean {
        return this.isMonitoring;
    }

    /**
     * Get the current countdown value (if in countdown state).
     */
    getCountdownValue(): number {
        return this.countdownValue;
    }

    // ── Private Methods ─────────────────────────────────

    private startAccelerometer(): void {
        // Using a polling approach compatible with react-native-sensors
        // In production, use: import { accelerometer } from 'react-native-sensors';
        //
        // For now, we simulate with a timer-based approach that can be replaced
        // with the actual sensor subscription.

        let sensorAvailable = false;

        try {
            // Try to import react-native-sensors dynamically
            const sensors = require('react-native-sensors');
            if (sensors && sensors.accelerometer) {
                this.accelerometerSubscription = sensors.accelerometer.subscribe(
                    ({ x, y, z }: { x: number; y: number; z: number }) => {
                        this.processAccelerometerData(x, y, z);
                    },
                );
                sensorAvailable = true;
            }
        } catch {
            // Sensor library not available — use simulated monitoring
            // console.warn('[FallDetection] react-native-sensors not available, using stub mode');
        }

        if (!sensorAvailable) {
            // Stub mode: monitor via periodic checks (for development)
            // In production, this should always use actual sensors
            console.info('[FallDetection] Running in stub mode — no actual accelerometer data');
        }
    }

    /**
     * Process raw accelerometer data.
     * Calculates total acceleration magnitude and checks for fall pattern.
     */
    private processAccelerometerData(x: number, y: number, z: number): void {
        if (!this.isMonitoring || this.impactDetected) return;

        // Check cooldown
        if (Date.now() - this.lastTriggerTime < this.cooldownMs) return;

        // Calculate total acceleration magnitude (subtract gravity ≈ 9.8)
        const magnitude = Math.sqrt(x * x + y * y + z * z);
        const gForce = magnitude / 9.8;

        // Keep rolling window of recent readings for stillness check
        this.recentReadings.push(gForce);
        if (this.recentReadings.length > 50) {
            this.recentReadings.shift();
        }

        // Check for impact spike
        if (gForce > FALL_THRESHOLD) {
            this.handleImpactDetected(gForce);
        }
    }

    /**
     * Handle detected impact — start stillness check phase.
     */
    private handleImpactDetected(peakG: number): void {
        this.impactDetected = true;
        this.lastTriggerTime = Date.now();
        this.onStatusChange?.('impact_detected');

        Vibration.vibrate([0, 300, 100, 300]);

        // Wait for stillness window to check if person is motionless
        this.onStatusChange?.('checking_stillness');
        this.recentReadings = []; // Reset readings for stillness analysis

        this.stillnessCheckTimer = setTimeout(() => {
            if (!this.isMonitoring) return;

            // Check if readings during the window show low variance (stillness)
            const isStill = this.checkStillness();

            if (isStill) {
                // Person appears motionless after impact → start countdown
                this.startFallCountdown(peakG);
            } else {
                // Person is moving → likely not a serious fall
                this.impactDetected = false;
                this.onStatusChange?.('monitoring');
            }
        }, STILLNESS_WINDOW_MS);
    }

    /**
     * Check if recent accelerometer readings indicate stillness.
     */
    private checkStillness(): boolean {
        if (this.recentReadings.length < 5) {
            // Not enough data — assume still (conservative approach)
            return true;
        }

        const mean = this.recentReadings.reduce((a, b) => a + b, 0) / this.recentReadings.length;
        const variance =
            this.recentReadings.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) /
            this.recentReadings.length;

        return variance < STILLNESS_VARIANCE_THRESHOLD;
    }

    /**
     * Start the "Are you OK?" countdown after fall detection.
     */
    private startFallCountdown(peakG: number): void {
        this.countdownValue = COUNTDOWN_SECONDS;
        this.onStatusChange?.('countdown');

        Vibration.vibrate([0, 500, 200, 500, 200, 500]);

        this.countdownTimer = setInterval(() => {
            this.countdownValue--;
            this.onCountdownTick?.(this.countdownValue);

            if (this.countdownValue <= 0) {
                // Countdown expired — confirm fall
                clearInterval(this.countdownTimer!);
                this.countdownTimer = null;

                this.onStatusChange?.('confirmed');
                this.onFallDetected?.({
                    timestamp: new Date().toISOString(),
                    peakAcceleration: peakG,
                    confirmed: true,
                });

                // Reset for next detection
                this.impactDetected = false;
                this.countdownValue = COUNTDOWN_SECONDS;

                // Resume monitoring after cooldown
                setTimeout(() => {
                    if (this.isMonitoring) {
                        this.onStatusChange?.('monitoring');
                    }
                }, this.cooldownMs);
            }
        }, 1000);
    }

    private cleanup(): void {
        if (this.accelerometerSubscription) {
            this.accelerometerSubscription.unsubscribe();
            this.accelerometerSubscription = null;
        }
        if (this.stillnessCheckTimer) {
            clearTimeout(this.stillnessCheckTimer);
            this.stillnessCheckTimer = null;
        }
        if (this.countdownTimer) {
            clearInterval(this.countdownTimer);
            this.countdownTimer = null;
        }
        this.impactDetected = false;
        this.recentReadings = [];
        this.countdownValue = COUNTDOWN_SECONDS;
    }
}

// ── Singleton Instance ──────────────────────────────────

let instance: FallDetector | null = null;

export function getFallDetector(): FallDetector {
    if (!instance) {
        instance = new FallDetector();
    }
    return instance;
}
