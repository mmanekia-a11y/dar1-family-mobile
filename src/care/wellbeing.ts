/**
 * SafeScore — real-time safety index, 0–100.
 *
 * Formula:  SafeScore(t) = Y(t) × Z(t)
 *
 *   Y(t) = 100 - K × Rcond(t)          Condition Signal Base  [55–100] with K=45
 *   Z(t) = 1   - Sacute(t)             SOS / Acute Gate       [0–1]
 *
 * Condition risk:  Rcond = Σ(wᵢ × rᵢ)  Σwᵢ = 1,  rᵢ ∈ [0,1]
 *
 * Condition signals alone cannot push the score below 55 — only acute events
 * (SOS, fall, crash, …) can reach the red-alert tier or floor.
 *
 * POC stubs: crime exposure and skin temperature default to 0 (no data source yet).
 * Wire real values into computeWellbeingFull as those sensors come online.
 */

import type { RoutineItem, HealthMetrics } from '../types';
import { COLORS } from './theme';

// ── Constants ─────────────────────────────────────────────

const K = 45; // condition deduction cap: Y spans [100 - K, 100]

// Condition signal weights (Σ = 1, per SafeScore spec)
const W = {
    heartRate: 0.25,
    crime:     0.25, // POC stub — no location data yet
    activity:  0.15,
    battery:   0.15,
    skinTemp:  0.10, // POC stub — no skin temp sensor yet
    network:   0.10,
} as const;

// ── Types ─────────────────────────────────────────────────

export type WellbeingBand = 'green' | 'amber' | 'red';

export interface DeviceMetrics {
    batteryLevel:   number;   // 0.0–1.0
    isCharging:     boolean;
    connectionType: 'wifi' | 'cellular' | 'none' | 'unknown';
    isConnected:    boolean;
}

export type AcuteEventType =
    | 'sos'            // Human-initiated callout — severity 1.0
    | 'fall_hard'      // Fall, no recovery motion — severity 1.0
    | 'crash'          // Vehicular accident — severity 1.0
    | 'voice_threat'   // Detected voice threat — severity 0.9
    | 'fire_alarm'     // Fire alarm active — severity 0.8
    | 'security_alarm' // Security alarm active — severity 0.7
    | 'fall_soft';     // Fall with recovery motion — severity 0.4

export interface AcuteEvent {
    type:   AcuteEventType;
    active: boolean;
}

const ACUTE_SEVERITY: Record<AcuteEventType, number> = {
    sos:            1.0,
    fall_hard:      1.0,
    crash:          1.0,
    voice_threat:   0.9,
    fire_alarm:     0.8,
    security_alarm: 0.7,
    fall_soft:      0.4,
};

export interface WellbeingBreakdown {
    // Normalised condition risks rᵢ ∈ [0,1]
    heartRateRisk:    number;
    activityRisk:     number;
    batteryRisk:      number;
    networkRisk:      number;
    crimeRisk:        number;  // POC: always 0
    skinTempRisk:     number;  // POC: always 0
    // Computed intermediates
    conditionBase:    number;  // Y(t) = 100 - K × Rcond, ∈ [55,100]
    acuteGate:        number;  // Z(t) = 1 - Sacute,       ∈ [0,1]
    // Routine adherence — separate dimension, not a SafeScore input
    routineAdherence: number;  // 0–100
}

export interface WellbeingResult {
    score:     number;
    band:      WellbeingBand;
    completed: number;
    total:     number;
    breakdown?: WellbeingBreakdown;
}

// ── Condition risk normalizers ────────────────────────────
// Each returns rᵢ ∈ [0,1]: 0 = nominal, 1 = maximum risk.
// POC uses population-level baselines; swap for personal rolling
// baselines (μᵢ, σᵢ) once available.

function rHeartRate(bpm: number): number {
    // Two-sided z-score vs population baseline: μ=70, σ=12 bpm.
    // zmax = 3 σ (36 bpm from baseline) → risk = 1.0.
    return Math.min(1, Math.abs(bpm - 70) / 36);
}

function rActivity(steps: number): number {
    // Ramps 0→1 as steps fall toward zero.
    // Below 2 000 steps signals possible immobility / incapacitation.
    return Math.max(0, Math.min(1, (2000 - steps) / 2000));
}

function rBattery(level: number, charging: boolean): number {
    // 0 above 30 %; two-segment linear ramp to 1.0 at 0 % (steeper below 10 %).
    // Charging restores the lifeline — treat as no risk.
    // Clamp level to [0,1] to guard against DeviceInfo returning -1 on simulator.
    const lvl = Math.max(0, Math.min(1, level));
    if (charging || lvl > 0.30) return 0;
    if (lvl >= 0.10) return (0.30 - lvl) / 0.20 * 0.50; // 0 → 0.5 over 30%→10%
    return 0.50 + (0.10 - lvl) / 0.10 * 0.50;            // 0.5 → 1.0 over 10%→0%
}

function rNetwork(type: DeviceMetrics['connectionType'], connected: boolean): number {
    if (type === 'wifi'     &&  connected) return 0.00; // high
    if (type === 'cellular' &&  connected) return 0.25; // mid
    if (type === 'cellular' && !connected) return 0.60; // low
    if (type === 'none'     || !connected) return 1.00; // none
    return 0.35; // unknown but nominally connected
}

// ── Acute gate ────────────────────────────────────────────

function computeSacute(events: AcuteEvent[]): number {
    // Worst active hazard — max, not sum (two concurrent emergencies don't
    // double the severity; one already demands an immediate response).
    let max = 0;
    for (const ev of events) {
        if (ev.active) max = Math.max(max, ACUTE_SEVERITY[ev.type]);
    }
    return max;
}

// ── Public API ────────────────────────────────────────────

/** Routine-only score — backward compat for contexts without health/device data. */
export function computeWellbeing(items: RoutineItem[]): WellbeingResult {
    const total     = items.length;
    const completed = items.filter(i => i.completed).length;
    const score     = total === 0 ? 100 : Math.round((completed / total) * 100);
    return { score, band: bandFor(score), completed, total };
}

/**
 * Full SafeScore: SafeScore = Y(t) × Z(t)
 *
 * Falls back gracefully when health or device data isn't available yet —
 * missing inputs default to neutral risk (0), so the score starts high
 * and decreases as real signals arrive.
 *
 * @param acuteEvents  Active hardware or software acute-event detections.
 *                     Defaults to [] (no events) for the POC.
 */
export function computeWellbeingFull(
    items:       RoutineItem[],
    health:      Partial<HealthMetrics> | null,
    device:      DeviceMetrics | null,
    acuteEvents: AcuteEvent[] = [],
): WellbeingResult {
    const total     = items.length;
    const completed = items.filter(i => i.completed).length;
    const routineAdherence = total === 0 ? 100 : Math.round((completed / total) * 100);

    // Condition risks rᵢ ∈ [0,1]. Missing individual signals (not just a missing
    // `health` object) default to no added risk — e.g. a backfilled reading with
    // a real heart rate but no SpO₂ sample for that hour shouldn't ding activity risk.
    const heartRateRisk = health?.heartRateBpm != null ? rHeartRate(health.heartRateBpm) : 0;
    const activityRisk  = health?.steps        != null ? rActivity(health.steps)         : 0;
    const batteryRisk   = device ? rBattery(device.batteryLevel, device.isCharging) : 0;
    const networkRisk   = device ? rNetwork(device.connectionType, device.isConnected) : 0;
    const crimeRisk     = 0; // POC: no location / crime data source
    const skinTempRisk  = 0; // POC: no skin temperature sensor

    // Rcond(t) = Σ(wᵢ × rᵢ)
    const Rcond =
        W.heartRate * heartRateRisk +
        W.crime     * crimeRisk     +
        W.activity  * activityRisk  +
        W.battery   * batteryRisk   +
        W.skinTemp  * skinTempRisk  +
        W.network   * networkRisk;

    const Y      = 100 - K * Rcond;             // condition base ∈ [55, 100]
    const Sacute = computeSacute(acuteEvents);
    const Z      = 1 - Sacute;                  // acute gate    ∈ [0, 1]
    const score  = Math.max(0, Math.round(Y * Z));

    const breakdown: WellbeingBreakdown = {
        heartRateRisk,
        activityRisk,
        batteryRisk,
        networkRisk,
        crimeRisk,
        skinTempRisk,
        conditionBase:    Math.round(Y),
        acuteGate:        Z,
        routineAdherence,
    };

    return { score, band: bandFor(score), completed, total, breakdown };
}

// ── Helpers ───────────────────────────────────────────────

export function bandFor(score: number): WellbeingBand {
    if (score >= 75) return 'green';
    if (score >= 40) return 'amber';
    return 'red';
}

export function bandColor(band: WellbeingBand): string {
    return band === 'green' ? COLORS.green : band === 'amber' ? COLORS.amber : COLORS.red;
}

export function bandSoftColor(band: WellbeingBand): string {
    return band === 'green' ? COLORS.greenSoft : band === 'amber' ? COLORS.amberSoft : COLORS.redSoft;
}

export function bandLabel(band: WellbeingBand): string {
    return band === 'green' ? 'Low Risk' : band === 'amber' ? 'Moderate Risk' : 'High Risk';
}
