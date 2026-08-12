import React, { useMemo, useState, useEffect, useRef, useCallback } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    ActivityIndicator,
    Modal,
    Animated,
    Image,
    useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RoutineItem, HealthMetrics, HealthSource, CircleMember } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { computeWellbeingFull, bandFor, bandColor, bandLabel } from '../care/wellbeing';
import type { DeviceMetrics, WellbeingBreakdown, WellbeingResult } from '../care/wellbeing';
import { CATEGORY_META, getCategoryMeta, formatTime } from '../care/mockData';
import { useRoutine } from '../care/RoutineContext';
import {
    getHealthMetrics,
    formatSyncAgo,
    healthSourceLabel,
} from '../care/healthData';
import { useAuth } from '../contexts/AuthContext';
import DeviceInfo from 'react-native-device-info';
import NetInfo from '@react-native-community/netinfo';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
    generateWellbeingSuggestions,
    type WellbeingMetricType,
    type WellbeingSuggestion,
} from '../utils/dar1AI';
import {
    submitVitals,
    getMyVitalsHistory,
    getMemberVitalsLatest,
    getMemberVitalsHistory,
    type VitalsSnapshot,
} from '../utils/vitalsApi';
import { getCircleMembers } from '../utils/circleApi';
import { getActiveSessionId } from '../utils/monitoringService';
import { apiRequest } from '../utils/apiClient';

// Mirrors the dashboard's profileImageSrc / HomeScreen's profileImageUri —
// profile_picture comes back as raw base64 (no data: prefix) or already as a data:/http(s) URL.
function profileImageUri(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (raw.startsWith('data:') || raw.startsWith('http')) return raw;
    if (raw.startsWith('/9j/'))   return `data:image/jpeg;base64,${raw}`;
    if (raw.startsWith('iVBOR')) return `data:image/png;base64,${raw}`;
    if (raw.startsWith('R0lGO')) return `data:image/gif;base64,${raw}`;
    return `data:image/jpeg;base64,${raw}`;
}
const AVATAR_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0891B2'];

/** Maps a submitted vitals snapshot's raw fields back into the shapes the rest of this
 * screen already renders (HealthMetrics/DeviceMetrics/WellbeingResult), for viewing a
 * circle member's last-synced data instead of this device's own live HealthKit/NetInfo reads. */
function healthFromSnapshot(snap: VitalsSnapshot | null): HealthMetrics | null {
    const v = snap?.vitals;
    if (!v || (v.heart_rate_bpm == null && v.steps == null && v.spo2_pct == null)) return null;
    return {
        heartRateBpm:     v.heart_rate_bpm ?? 0,
        steps:            v.steps ?? 0,
        stepsGoal:        v.steps_goal ?? 5000,
        sleepMinutes:      v.sleep_minutes ?? 0,
        sleepDeepMinutes: v.sleep_deep_minutes,
        sleepRemMinutes:  v.sleep_rem_minutes,
        sleepBedtime:     v.sleep_bedtime,
        sleepWakeup:      v.sleep_wakeup,
        spo2:             v.spo2_pct ?? 0,
        source:           (snap!.source as HealthSource) ?? 'mock',
        lastSync:         snap!.recorded_at,
    };
}

function deviceFromSnapshot(snap: VitalsSnapshot | null): DeviceMetrics | null {
    const d = snap?.device;
    if (!d || (d.battery_pct == null && d.connection_type == null)) return null;
    return {
        batteryLevel:   (d.battery_pct ?? 0) / 100,
        isCharging:     d.is_charging ?? false,
        connectionType: (d.connection_type as DeviceMetrics['connectionType']) ?? 'unknown',
        isConnected:    d.is_connected ?? false,
    };
}

function wellbeingFromSnapshot(snap: VitalsSnapshot | null): WellbeingResult | null {
    const wb = snap?.wellbeing;
    if (wb == null) return null;
    return {
        score:     wb.score,
        band:      wb.band,
        completed: wb.routine_completed,
        total:     wb.routine_total,
        breakdown: wb.breakdown ? {
            heartRateRisk:    wb.breakdown.heart_rate_risk,
            activityRisk:     wb.breakdown.activity_risk,
            batteryRisk:      wb.breakdown.battery_risk,
            networkRisk:      wb.breakdown.network_risk,
            crimeRisk:        0,
            skinTempRisk:     0,
            conditionBase:    wb.breakdown.condition_base,
            acuteGate:        wb.breakdown.acute_gate,
            routineAdherence: wb.breakdown.routine_pct,
        } : undefined,
    };
}

const VITALS_LAST_SYNC_KEY = '@mantle_vitals_last_sync';
const VITALS_SYNC_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

// ── Battery drain-rate helpers ────────────────────────────
const BATTERY_HISTORY_KEY = '@mantle_battery_history_v1';
const DRAIN_WINDOW_MS     = 180 * 60 * 1000; // trailing 180 min
const MAX_HISTORY_MS      = 25 * 3_600_000;  // prune snapshots older than 25 h

interface BatterySnap { pct: number; isCharging: boolean; ts: number; }

async function recordBatterySnap(snap: BatterySnap): Promise<BatterySnap[]> {
    try {
        const raw    = await AsyncStorage.getItem(BATTERY_HISTORY_KEY);
        const hist: BatterySnap[] = raw ? JSON.parse(raw) : [];
        const cutoff = Date.now() - MAX_HISTORY_MS;
        const pruned = hist.filter(s => s.ts > cutoff);
        pruned.push(snap);
        await AsyncStorage.setItem(BATTERY_HISTORY_KEY, JSON.stringify(pruned));
        return pruned;
    } catch {
        return [snap];
    }
}

function computeDrainRatePerHour(history: BatterySnap[]): number | null {
    const sorted = [...history].sort((a, b) => a.ts - b.ts);
    if (sorted.length < 2) return null;

    // Find the most recent time charging ended (last recharge)
    let lastRechargeEnd = 0;
    for (let i = 1; i < sorted.length; i++) {
        if (sorted[i - 1].isCharging && !sorted[i].isCharging) {
            lastRechargeEnd = sorted[i].ts;
        }
    }
    const effectiveStart = Math.max(Date.now() - DRAIN_WINDOW_MS, lastRechargeEnd);

    let totalDrain = 0;
    let totalHours = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i];
        const b = sorted[i + 1];
        if (a.ts < effectiveStart || a.isCharging) continue; // skip charging intervals
        const dPct = a.pct - b.pct;
        const dHrs = (b.ts - a.ts) / 3_600_000;
        if (dHrs > 0 && dPct > 0) { totalDrain += dPct; totalHours += dHrs; }
    }
    return totalHours < 1 / 60 ? null : totalDrain / totalHours;
}

// Builds a 24-slot array for the trailing 24h window, index 0 = 23h ago … index 23 = current hour.
// (Bucketing by raw hour-of-day and only keeping marks < currentHour would drop yesterday's hours.)
function buildRollingHourly(points: { ts: number; val: number }[]): (number | null)[] {
    const currentH = new Date().getHours();
    return Array.from({ length: 24 }, (_, i) => {
        const hr = (currentH - (23 - i) + 24) % 24;
        const bucket = points.filter(p => new Date(p.ts).getHours() === hr);
        if (bucket.length === 0) return null;
        return Math.round(bucket.reduce((sum, p) => sum + p.val, 0) / bucket.length);
    });
}

function buildHourlyBatteryTrend(history: BatterySnap[], currentPct: number): (number | null)[] {
    const trend = buildRollingHourly(history.map(s => ({ ts: s.ts, val: s.pct })));
    trend[trend.length - 1] = currentPct;
    return trend;
}

function formatTimeLeft(hrs: number): string {
    if (hrs >= 24) return `${Math.floor(hrs / 24)}d ${Math.round(hrs % 24)}h`;
    if (hrs >= 1)  return `${Math.floor(hrs)}h ${Math.round((hrs % 1) * 60)}m`;
    return `${Math.round(hrs * 60)}m`;
}

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:         '#191B21',
    card:       '#21242C',
    border:     'rgba(255,255,255,0.07)',
    text:       '#FFFFFF',
    textSec:    '#6B7280',
    textDim:    '#374151',
    icon:       'rgba(255,255,255,0.75)',
    blue:       '#3B82F6',
    blueSoft:   'rgba(59,130,246,0.14)',
    green:      '#22C55E',
    greenSoft:  'rgba(34,197,94,0.14)',
    amber:      '#F59E0B',
    amberSoft:  'rgba(245,158,11,0.14)',
    red:        '#EF4444',
    redSoft:    'rgba(239,68,68,0.14)',
    purple:     '#A78BFA',
    purpleSoft: 'rgba(167,139,250,0.14)',
    teal:       '#2DD4BF',
    tealSoft:   'rgba(45,212,191,0.14)',
    track:      'rgba(255,255,255,0.09)',
    chartGrid:  'rgba(255,255,255,0.06)',
} as const;

const LIGHT = {
    bg:         '#F4F6F9',
    card:       '#FFFFFF',
    border:     'rgba(0,0,0,0.07)',
    text:       '#0F172A',
    textSec:    '#64748B',
    textDim:    '#CBD5E1',
    icon:       'rgba(0,0,0,0.60)',
    blue:       '#3B82F6',
    blueSoft:   '#EFF6FF',
    green:      '#22C55E',
    greenSoft:  '#F0FDF4',
    amber:      '#D97706',
    amberSoft:  '#FFFBEB',
    red:        '#EF4444',
    redSoft:    '#FEF2F2',
    purple:     '#8B5CF6',
    purpleSoft: '#F5F3FF',
    teal:       '#0D9488',
    tealSoft:   '#F0FDFA',
    track:      '#E2E8F0',
    chartGrid:  'rgba(0,0,0,0.04)',
} as const;

type Palette = Record<keyof typeof DARK, string>;

type RootStackParamList = {
    Home: undefined;
    SafeWellbeing: undefined;
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'SafeWellbeing'>;
};


// ── Inline Bar Chart ───────────────────────────────────────
// Real syncs are sparse (30-min cooldown, only on focus/routine completion), so most hourly
// slots have no reading. Rather than fabricate a value for every hour, this only draws a bar
// for real data points — so gaps in the data just mean fewer bars instead of implied (fake)
// measurements. Matches the bar style used everywhere else in this screen (BarChart, ScoreBarChart).
// `values` is a 24-slot rolling window: index 0 = 23h ago … index n-1 = current hour.
function InlineBarChart({ values, color, T }: {
    values: (number | null)[];
    color: string;
    bgColor: string;
    T: Palette;
}) {
    const n = values.length;
    const reals = values.filter((v): v is number => v != null);

    const CH        = 44; // chart area height
    const BAR_MIN_H = 4;
    const formatAgo = (h: number) => (h === 0 ? 'Now' : `${h}h ago`);

    if (reals.length === 0) {
        return (
            <View style={[SS.hrEcgWrap, { justifyContent: 'center', alignItems: 'center' }]}>
                <Text style={{ fontSize: 10, color: T.textSec }}>No readings yet</Text>
            </View>
        );
    }

    const maxVal   = Math.max(...reals);
    const minVal   = Math.min(...reals);
    // When every real reading is identical (common with only a handful of points so far),
    // (v - minVal) / range is 0 for all of them — every bar would collapse to BAR_MIN_H and
    // a row of 3px-wide, 4px-tall rounded rects at the floor reads as dots, not bars. Render
    // flat-but-nonzero data as a clear mid-height plateau instead — except flat-at-zero (e.g.
    // 0 steps repeatedly), where a plateau would misleadingly suggest real magnitude; that
    // case gets a true 0-height bar with just a small dot marking each real (zero) reading.
    const isFlat    = maxVal === minVal;
    const isAllZero = isFlat && maxVal === 0;
    const range     = maxVal - minVal || 1;
    const firstIdx  = values.findIndex(v => v != null);

    return (
        <View style={SS.hrEcgWrap}>
            <View style={{ height: CH, flexDirection: 'row', alignItems: 'flex-end' }}>
                {values.map((v, i) => {
                    if (v == null) return <View key={i} style={{ flex: 1 }} />;
                    const isLatest = i === n - 1;
                    const barColor = isLatest ? color : color + 'B0';
                    if (isAllZero) {
                        return (
                            <View key={i} style={{ flex: 1, alignItems: 'center' }}>
                                <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: barColor }} />
                            </View>
                        );
                    }
                    const barH = isFlat
                        ? Math.round(CH * 0.6)
                        : Math.max(BAR_MIN_H, Math.round(((v - minVal) / range) * (CH - BAR_MIN_H)));
                    return (
                        <View key={i} style={{ flex: 1, alignItems: 'center' }}>
                            <View
                                style={{
                                    width: 3,
                                    height: barH,
                                    borderRadius: 1.5,
                                    backgroundColor: barColor,
                                }}
                            />
                        </View>
                    );
                })}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                <Text style={{ fontSize: 7, color: T.textSec }}>
                    {firstIdx >= 0 ? formatAgo(n - 1 - firstIdx) : ''}
                </Text>
                <Text style={{ fontSize: 7, color: T.textSec, fontWeight: '600' }}>Now</Text>
            </View>
        </View>
    );
}

// ── Arc Gauge (SpO₂) ──────────────────────────────────────
// Opens at the bottom: starts at 315° (lower-left), sweeps 270° clockwise to 225° (lower-right).
function ArcGauge({
    size = 112,
    progress = 97,
    color,
    trackColor,
    segments = 24,
    thickness = 5,
    length = 13,
    startAngle = 315,
    sweepAngle = 270,
    children,
}: {
    size?: number;
    progress?: number;
    color: string;
    trackColor: string;
    segments?: number;
    thickness?: number;
    length?: number;
    startAngle?: number;
    sweepAngle?: number;
    children?: React.ReactNode;
}) {
    const filled = Math.round((Math.max(0, Math.min(100, progress)) / 100) * segments);
    return (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
            {Array.from({ length: segments }).map((_, i) => (
                <View
                    key={i}
                    pointerEvents="none"
                    style={{
                        position: 'absolute',
                        width: size,
                        height: size,
                        alignItems: 'center',
                        transform: [{ rotate: `${startAngle + (i / segments) * sweepAngle}deg` }],
                    }}>
                    <View
                        style={{
                            width: thickness,
                            height: length,
                            marginTop: 3,
                            borderRadius: thickness / 2,
                            backgroundColor: i < filled ? color : trackColor,
                        }}
                    />
                </View>
            ))}
            <View style={{ position: 'absolute', alignItems: 'center', justifyContent: 'center' }}>
                {children}
            </View>
        </View>
    );
}

// ── Score Bar Chart (matches Home ScoreBarChart) ──────────
const CHART_H   = 96;
const CHART_PAD = { h: 4, v: 18 };

function formatHourLabel(ts: number): string {
    const hr = new Date(ts).getHours();
    if (hr === 0)  return '12a';
    if (hr === 12) return '12p';
    return hr < 12 ? `${hr}a` : `${hr - 12}p`;
}

function buildXLabels(n: number, timestamps?: number[]): (string | null)[] {
    if (timestamps && timestamps.length === n) {
        const step = Math.max(1, Math.floor(n / 5));
        return timestamps.map((ts, i) =>
            (i % step === 0 || i === n - 1) ? formatHourLabel(ts) : null,
        );
    }
    const now = new Date();
    const h = now.getHours();
    return Array.from({ length: n }, (_, i) => {
        if (i % 6 !== 0 && i !== n - 1) return null;
        const hr = (h - (n - 1 - i) + 24) % 24;
        if (hr === 0)  return '12a';
        if (hr === 12) return '12p';
        return hr < 12 ? `${hr}a` : `${hr - 12}p`;
    });
}

function ScoreBarChart({
    scores,
    timestamps,
    color,
    width,
    T,
    visibleCount,
}: {
    scores: number[];
    timestamps?: number[];
    color: string;
    width: number;
    T: Palette;
    visibleCount?: number;
}) {
    const n      = scores.length;
    // Fixed 0–100 scale (SafeScore's actual range) rather than the visible min/max — otherwise
    // a real 8-point fluctuation (e.g. 82→90) gets stretched to fill the whole chart height and
    // reads as a drastic swing, when day to day it's a minor, in-band change.
    const minS   = 0;
    const maxS   = 100;
    const range  = maxS - minS;
    const innerH = CHART_H - CHART_PAD.v * 2;
    // Real scores mostly sit in the 70-95 band, so on a true 0-100 scale nearly every bar
    // pins to the ceiling — reads as a maxed-out gauge rather than a real signal. Headroom
    // keeps the scale honest (still 0-100) while leaving room above even a perfect 100.
    const HEADROOM = 0.85;

    const slotW   = width / (visibleCount ?? n);
    const totalW  = slotW * n;
    const barW    = Math.max(2, slotW * 0.6);
    const xLabels = buildXLabels(n, timestamps);

    const barProgressRef = useRef<Animated.Value[]>([]);
    if (barProgressRef.current.length !== n) {
        barProgressRef.current = scores.map(() => new Animated.Value(0));
    }
    const barProgress = barProgressRef.current;

    useEffect(() => {
        barProgress.forEach(v => v.setValue(0));
        const anim = Animated.stagger(
            28,
            barProgress.map(v =>
                Animated.spring(v, {
                    toValue: 1,
                    useNativeDriver: false,
                    tension: 38,
                    friction: 11,
                })
            ),
        );
        anim.start();
        return () => anim.stop();
    }, [n]);

    return (
        <View style={{ width: totalW }}>
            <View style={{ width: totalW, height: CHART_H, overflow: 'hidden' }}>
                {[0.25, 0.5, 0.75].map(t => (
                    <View
                        key={t}
                        style={{
                            position: 'absolute',
                            left: 0, right: 0,
                            top: CHART_PAD.v + (1 - t) * innerH,
                            height: StyleSheet.hairlineWidth,
                            backgroundColor: T.chartGrid,
                        }}
                    />
                ))}
                {scores.map((s, i) => {
                    const isNow = i === n - 1;
                    const barH  = Math.max(3, ((s - minS) / range) * innerH * HEADROOM);
                    const x     = i * slotW + (slotW - barW) / 2;
                    const y     = CHART_PAD.v + innerH - barH;
                    const anim  = barProgress[i];

                    const animH   = anim.interpolate({ inputRange: [0, 1], outputRange: [0, barH] });
                    const animTop = anim.interpolate({ inputRange: [0, 1], outputRange: [CHART_PAD.v + innerH, y] });
                    const labelOpacity = anim.interpolate({ inputRange: [0.55, 1], outputRange: [0, 1] });
                    const labelTop = anim.interpolate({ inputRange: [0, 1], outputRange: [CHART_PAD.v + innerH - 13, y - 13] });

                    return (
                        <React.Fragment key={i}>
                            <Animated.View
                                style={{
                                    position: 'absolute',
                                    left:            x,
                                    top:             animTop,
                                    width:           barW,
                                    height:          animH,
                                    borderRadius:    barW / 3,
                                    backgroundColor: isNow ? color : color + '45',
                                }}
                            />
                            <Animated.Text
                                style={{
                                    position:   'absolute',
                                    left:       i * slotW,
                                    width:      slotW,
                                    textAlign:  'center',
                                    top:        labelTop,
                                    opacity:    labelOpacity,
                                    color:      isNow ? color : T.textSec,
                                    fontSize:   Math.max(7, Math.min(9, slotW * 0.65)),
                                    fontWeight: '600',
                                }}>
                                {s}
                            </Animated.Text>
                        </React.Fragment>
                    );
                })}
            </View>
            <View style={{ width: totalW, height: 14, marginTop: 4 }}>
                {xLabels.map((label, i) =>
                    label ? (
                        <Text
                            key={i}
                            style={{
                                position:   'absolute',
                                left:       i * slotW,
                                width:      slotW,
                                textAlign:  'center',
                                color:      i === n - 1 ? color : T.textSec,
                                fontSize:   Math.max(7, Math.min(9, slotW * 0.85)),
                                fontWeight: i === n - 1 ? '700' : '500',
                            }}>
                            {label}
                        </Text>
                    ) : null
                )}
            </View>
        </View>
    );
}

// ── Status Badge ──────────────────────────────────────────
function StatusBadge({ label, color }: { label: string; color: string }) {
    return (
        <View style={[SS.badge, { backgroundColor: color + '22' }]}>
            <View style={[SS.badgeDot, { backgroundColor: color }]} />
            <Text style={[SS.badgeTxt, { color }]}>{label}</Text>
        </View>
    );
}


// ── Section Header ────────────────────────────────────────
function SectionHeader({ title, subtitle, T }: { title: string; subtitle?: string; T: Palette }) {
    return (
        <View style={SS.sectionHeader}>
            <Text style={[SS.sectionTitle, { color: T.text }]}>{title}</Text>
            {subtitle ? <Text style={[SS.sectionSub, { color: T.textSec }]}>{subtitle}</Text> : null}
        </View>
    );
}

// ── Routine Row ───────────────────────────────────────────
function RoutineRow({ item, T }: { item: RoutineItem; T: Palette }) {
    const meta = getCategoryMeta(item.category);
    const now = new Date();
    const [h, m] = item.time.split(':').map(Number);
    const itemDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    const isPast = itemDate < now;

    const statusColor = item.completed ? T.green : isPast ? T.red : T.textSec;
    const statusIcon  = item.completed ? 'check-circle' : isPast ? 'cancel' : 'schedule';

    return (
        <View style={SS.routineRow}>
            <View style={[SS.routineIconBox, { backgroundColor: meta.color + '18' }]}>
                <Icon name={meta.icon} size={16} color={meta.color} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={[SS.routineTitle, { color: T.text }]} numberOfLines={1}>{item.title}</Text>
                <Text style={[SS.routineTime, { color: T.textSec }]}>{formatTime(item.time)} · {meta.label}</Text>
            </View>
            <Icon name={statusIcon} size={20} color={statusColor} />
        </View>
    );
}

// ── Metric Detail: Types ──────────────────────────────────
type MetricType = 'safeScore' | 'heartRate' | 'spo2' | 'temperature' | 'sleep' | 'steps';

const METRIC_HISTORY: Record<MetricType, { days: string[]; values: number[]; unit: string }> = {
    safeScore:   { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [72, 68, 80, 75, 78, 82, 84],   unit: 'pts'   },
    heartRate:   { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [72, 68, 75, 71, 69, 74, 70],   unit: 'BPM' },
    spo2:        { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [97, 96, 98, 97, 95, 97, 98],   unit: '%'   },
    temperature: { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [98.4, 98.2, 98.6, 98.3, 98.5, 98.7, 98.4], unit: '°F' },
    sleep:       { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [7.2, 6.8, 7.5, 6.5, 8.0, 7.0, 7.3], unit: 'hrs' },
    steps:       { days: ['Mon','Tue','Wed','Thu','Fri','Sat','Today'], values: [4200, 3800, 5100, 4600, 3200, 6000, 4900], unit: 'steps' },
};


const STATIC_AI_SUGGESTIONS: Record<MetricType, { title: string; body: string }[]> = {
    safeScore: [
        { title: 'Complete the missed routine', body: 'Completing the outstanding medication reminder today is the single biggest lever to push the score above 90 this week.' },
        { title: 'Build a 3-day streak', body: 'Three consecutive days with all routines completed would raise the weekly adherence rate to 85% and add roughly 6 points to the Safe Score.' },
        { title: 'Keep the device charged overnight', body: 'A device that stays above 20% ensures location tracking and emergency alerts are always available — protecting the Device & Safety component of the score.' },
    ],
    heartRate: [
        { title: 'Consistent resting rate', body: 'Your resting heart rate has stayed in the healthy 68–75 BPM range all week. Keep up the morning walk routine to maintain this.' },
        { title: 'Wednesday elevation', body: 'The slight spike on Wednesday likely correlates with reduced sleep the prior night — 7–8 hours of sleep helps regulate resting heart rate.' },
    ],
    spo2: [
        { title: 'Excellent oxygen levels', body: 'SpO₂ consistently above 96% is excellent for daily function. Staying hydrated and maintaining good posture helps keep blood oxygen optimal.' },
        { title: 'Friday dip worth noting', body: '95% is still within normal limits, but if readings below 96% become frequent, bring it up at the next check-up.' },
    ],
    temperature: [
        { title: 'Stable all week', body: 'Body temperature held steady between 98.2–98.7 °F — a strong sign of healthy immune function and recovery.' },
        { title: 'Best time to measure', body: 'Taking temperature right after waking, before any activity, gives the most consistent and reliable baseline reading.' },
    ],
    sleep: [
        { title: 'Boost your sleep floor', body: 'Tuesday and Thursday nights came in at 6h 30m. Moving bedtime 30 minutes earlier on those days would bring totals closer to the 7–8 hour target.' },
        { title: 'Friday was your best night', body: 'You hit 8 hours on Friday — aim to replicate it with a consistent 10:00 PM bedtime and no screens 45 minutes before bed.' },
        { title: 'Cool room, deeper sleep', body: 'Keeping the bedroom between 65–68 °F significantly lengthens deep sleep stages, improving overnight recovery.' },
    ],
    steps: [
        { title: 'So close to your goal', body: "Averaging ~4,500 steps/day. A brisk 10-minute walk after lunch is usually all it takes to clear the 5,000 daily target." },
        { title: 'Replicate Saturday', body: "Saturday's 6,000-step count was the weekly best — identify what made that day different and build it into the routine." },
        { title: 'Break up Wednesday', body: 'Only 3,200 steps on Wednesday. A gentle reminder at 2 PM on low-activity days helps break up long sedentary stretches.' },
    ],
};

const METRIC_META: Record<MetricType, { title: string; icon: string; sub: string }> = {
    safeScore:   { title: 'Safe Score',        icon: 'shield',          sub: 'Composite score · Past 24 hours' },
    heartRate:   { title: 'Heart Rate',        icon: 'favorite',        sub: 'Resting BPM · Past 24 hours' },
    spo2:        { title: 'Blood Oxygen',       icon: 'air',             sub: 'SpO₂ · Past 24 hours' },
    temperature: { title: 'Body Temperature',  icon: 'thermostat',      sub: 'Fahrenheit · Past 24 hours' },
    sleep:       { title: 'Sleep',             icon: 'bedtime',         sub: 'Total hours · Past 24 hours' },
    steps:       { title: 'Daily Steps',       icon: 'directions-walk', sub: 'Step count · Past 24 hours' },
};

const METRIC_COLOR_KEY: Record<MetricType, keyof Palette> = {
    safeScore:   'blue',
    heartRate:   'red',
    spo2:        'blue',
    temperature: 'teal',
    sleep:       'purple',
    steps:       'amber',
};

function formatBarValue(value: number, metric: MetricType): string {
    switch (metric) {
        case 'safeScore':   return String(value);
        case 'heartRate':   return String(value);
        case 'spo2':        return `${value}%`;
        case 'temperature': return value.toFixed(1);
        case 'sleep':       return `${value}h`;
        case 'steps':       return value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value);
    }
}

// ── Bar Chart ─────────────────────────────────────────────
function BarChart({ metric, color, T, days, values: rawValues }: {
    metric: MetricType;
    color: string;
    T: Palette;
    days: string[];
    values: (number | null)[];
}) {
    const values = rawValues.map(v => v ?? 0);

    // SafeScore is always out of 100 — scale against that fixed range rather than the visible
    // min/max, otherwise a real 8-point fluctuation reads as a drastic swing. Other metrics
    // (heart rate, steps, ...) don't have a fixed natural scale, so those stay auto-ranged.
    const maxVal = metric === 'safeScore' ? 100 : Math.max(...values);
    const minVal = metric === 'safeScore' ? 0   : Math.min(...values);
    const range  = maxVal - minVal || 1;
    const BAR_MAX_H = 96;
    const BAR_MIN_H = 20;
    // Same reasoning as the hero ScoreBarChart: on the fixed 0-100 scale, typical scores peg
    // near the top and look maxed-out. Leave headroom above even a perfect 100.
    const HEADROOM = metric === 'safeScore' ? 0.85 : 1;

    return (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: BAR_MAX_H + 52 }}>
            {values.map((val, i) => {
                const isToday = i === values.length - 1;
                const normalised = (val - minVal) / range;
                const barH = val === 0 ? 0 : Math.round(normalised * HEADROOM * (BAR_MAX_H - BAR_MIN_H)) + BAR_MIN_H;
                return (
                    <View key={i} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end' }}>
                        {val > 0 && (
                            <Text style={[SS.barValLabel, { color: isToday ? color : T.textSec }]}>
                                {formatBarValue(val, metric)}
                            </Text>
                        )}
                        <View style={[SS.bar, {
                            height: barH,
                            backgroundColor: isToday ? color : color + '48',
                            borderRadius: 6,
                        }]} />
                        <View style={{ height: 14, marginTop: 5 }}>
                            <Text
                                numberOfLines={1}
                                style={{
                                    position: 'absolute',
                                    width: 36,
                                    left: '50%',
                                    transform: [{ translateX: -18 }],
                                    textAlign: 'center',
                                    fontSize: 10,
                                    color: isToday ? T.text : T.textSec,
                                    fontWeight: isToday ? '700' : '400',
                                }}>
                                {days[i]}
                            </Text>
                        </View>
                    </View>
                );
            })}
        </View>
    );
}

// ── Metric Detail Modal ───────────────────────────────────
function MetricDetailModal({ metric, visible, onClose, T, health, routineItems, wellbeingScore, personName, realChartData, wellbeingBreakdown }: {
    metric: MetricType | null;
    visible: boolean;
    onClose: () => void;
    T: Palette;
    health: import('../types').HealthMetrics | null;
    routineItems: import('../types').RoutineItem[];
    wellbeingScore: number;
    personName?: string;
    realChartData?: Partial<Record<MetricType, { days?: string[]; values?: (number | null)[] }>>;
    wellbeingBreakdown?: import('../care/wellbeing').WellbeingBreakdown;
}) {
    const [dynamicSuggestions, setDynamicSuggestions] = useState<WellbeingSuggestion[] | null>(null);
    const [suggestionsLoading, setSuggestionsLoading] = useState(false);
    const loadedFor = useRef<MetricType | null>(null);

    useEffect(() => {
        if (!visible || !metric || loadedFor.current === metric) return;

        setSuggestionsLoading(true);
        setDynamicSuggestions(null);
        loadedFor.current = metric;

        const unit = METRIC_HISTORY[metric].unit;
        const realValues = realChartData?.[metric]?.values;
        const weekHistory = realValues
            ? realValues.map(v => v ?? 0)
            : METRIC_HISTORY[metric].values;
        const currentValue = weekHistory[weekHistory.length - 1] ?? null;

        const missedItems = routineItems
            .filter(item => {
                if (item.completed) return false;
                const [h, m] = item.time.split(':').map(Number);
                const d = new Date();
                d.setHours(h, m, 0, 0);
                return d < new Date();
            })
            .map(item => item.title);

        const adherence = routineItems.length > 0
            ? Math.round((routineItems.filter(i => i.completed).length / routineItems.length) * 100)
            : undefined;

        generateWellbeingSuggestions({
            metric:           metric as WellbeingMetricType,
            currentValue,
            weekHistory,
            unit,
            routineAdherence: metric === 'safeScore' ? adherence : undefined,
            missedItems:      metric === 'safeScore' ? missedItems : undefined,
            personName,
        }).then(suggestions => {
            setDynamicSuggestions(suggestions.length > 0 ? suggestions : null);
        }).catch(() => {
            setDynamicSuggestions(null);
        }).finally(() => {
            setSuggestionsLoading(false);
        });
    }, [visible, metric, routineItems, personName]);

    // Reset when modal closes so the next open re-fetches for fresh data
    useEffect(() => {
        if (!visible) {
            loadedFor.current = null;
        }
    }, [visible]);

    if (!metric) return null;
    const meta     = METRIC_META[metric];
    const colorKey = METRIC_COLOR_KEY[metric];
    const color    = T[colorKey] as string;
    const suggestions: { title: string; body: string }[] =
        dynamicSuggestions ?? STATIC_AI_SUGGESTIONS[metric];

    // Build 24h chart data: real vitals history when available, else current reading only
    const curH = new Date().getHours();
    const hourLabels = Array.from({ length: 24 }, (_, i) => {
        if (i === 23) return 'Now';
        if (i % 6 !== 0) return '';
        const hr = (curH - (23 - i) + 24) % 24;
        if (hr === 0) return '12a';
        if (hr === 12) return '12p';
        return hr < 12 ? `${hr}a` : `${hr - 12}p`;
    });
    const liveValue = (() => {
        switch (metric) {
            case 'safeScore':   return wellbeingScore;
            case 'heartRate':   return health?.heartRateBpm ?? null;
            case 'spo2':        return health?.spo2 ?? null;
            case 'steps':       return health?.steps ?? null;
            case 'sleep':       return health ? Math.round((health.sleepMinutes / 60) * 10) / 10 : null;
            case 'temperature': return 98.4;
        }
    })();
    const real        = realChartData?.[metric];
    const chartDays   = real?.days   ?? hourLabels;
    const fallback24h = [...Array<number | null>(23).fill(null), liveValue];
    const chartValues = real?.values ?? fallback24h;

    return (
        <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
            <View style={SS.modalBackdrop}>
                <TouchableOpacity style={StyleSheet.absoluteFill} onPress={onClose} activeOpacity={1} />
                <View style={[SS.modalSheet, { backgroundColor: T.card }]}>
                    <View style={[SS.modalHandle, { backgroundColor: T.track }]} />

                    {/* Header */}
                    <View style={SS.modalHeader}>
                        <View style={[SS.cardIconBox, { backgroundColor: color + '22', width: 36, height: 36 }]}>
                            <Icon name={meta.icon} size={18} color={color} />
                        </View>
                        <View style={{ flex: 1, marginLeft: 10 }}>
                            <Text style={[SS.modalTitle, { color: T.text }]}>{meta.title}</Text>
                            <Text style={[SS.modalSub, { color: T.textSec }]}>{meta.sub}</Text>
                        </View>
                        <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                            <Icon name="close" size={22} color={T.textSec} />
                        </TouchableOpacity>
                    </View>

                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={SS.modalScroll}>
                        {/* Bar chart */}
                        <View style={[SS.modalChartBox, { backgroundColor: T.bg }]}>
                            <BarChart
                                metric={metric}
                                color={color}
                                T={T}
                                days={chartDays}
                                values={chartValues}
                            />
                        </View>

                        {/* Score breakdown — safeScore only */}
                        {metric === 'safeScore' && (
                            <>
                                <View style={SS.aiSectionHeader}>
                                    <Icon name="bar-chart" size={15} color={color} />
                                    <Text style={[SS.aiSectionTitle, { color: T.text }]}>Score Breakdown</Text>
                                </View>
                                {[
                                    { label: 'Routine Adherence', icon: 'checklist', color: '#22C55E',
                                      pct: wellbeingBreakdown ? wellbeingBreakdown.routineAdherence / 100 : 0 },
                                    { label: 'Health Vitals', icon: 'favorite', color: '#3B82F6',
                                      pct: wellbeingBreakdown ? 1 - (wellbeingBreakdown.heartRateRisk + wellbeingBreakdown.activityRisk) / 2 : 0 },
                                    { label: 'Device & Safety', icon: 'shield', color: '#A78BFA',
                                      pct: wellbeingBreakdown ? 1 - (wellbeingBreakdown.batteryRisk + wellbeingBreakdown.networkRisk) / 2 : 0 },
                                ].map(row => (
                                    <View key={row.label} style={[SS.breakdownRow, { backgroundColor: T.bg, borderColor: T.border }]}>
                                        <View style={[SS.cardIconBox, { backgroundColor: row.color + '22' }]}>
                                            <Icon name={row.icon} size={15} color={row.color} />
                                        </View>
                                        <View style={{ flex: 1, gap: 6 }}>
                                            <View style={SS.breakdownLabelRow}>
                                                <Text style={[SS.breakdownLabel, { color: T.text }]}>{row.label}</Text>
                                                <Text style={[SS.breakdownPct, { color: row.color }]}>{Math.round(row.pct * 100)}%</Text>
                                            </View>
                                            <View style={[SS.stepsTrack, { backgroundColor: T.track, marginBottom: 0 }]}>
                                                <View style={[SS.stepsFill, { width: `${Math.round(row.pct * 100)}%`, backgroundColor: row.color }]} />
                                            </View>
                                        </View>
                                    </View>
                                ))}
                                <View style={{ height: 8 }} />
                            </>
                        )}

                        {/* AI Suggestions */}
                        <View style={SS.aiSectionHeader}>
                            <Icon name="auto-awesome" size={15} color={color} />
                            <Text style={[SS.aiSectionTitle, { color: T.text }]}>AI Suggestions</Text>
                            {suggestionsLoading && (
                                <ActivityIndicator size="small" color={color} style={{ marginLeft: 8 }} />
                            )}
                        </View>
                        {suggestions.map((s, i) => (
                            <View key={i} style={[SS.aiCard, { backgroundColor: T.bg, borderColor: color + '35' }]}>
                                <View style={[SS.aiAccent, { backgroundColor: color }]} />
                                <View style={{ flex: 1 }}>
                                    <Text style={[SS.aiCardTitle, { color: T.text }]}>{s.title}</Text>
                                    <Text style={[SS.aiCardBody, { color: T.textSec }]}>{s.body}</Text>
                                </View>
                            </View>
                        ))}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

// ── Screen ────────────────────────────────────────────────
export default function SafeWellbeingScreen({ navigation }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const { authState, activeMembership } = useAuth();
    const T = mode === 'light' ? LIGHT : DARK;

    const { todayEvents, completedIds } = useRoutine();
    const items = useMemo(
        () => todayEvents.map(e => ({ ...e, completed: completedIds.has(e.id) })),
        [todayEvents, completedIds],
    );
    // This device's own live HealthKit/battery/network reads — always self, regardless of
    // who's being viewed below. Feeds syncVitals (never submits on someone else's behalf)
    // and the "self" branch of the viewed health/device/wellbeing values.
    const [selfHealth, setSelfHealth] = useState<HealthMetrics | null>(null);
    const [selfDevice, setSelfDevice] = useState<DeviceMetrics | null>(null);
    const [selectedMetric, setSelectedMetric] = useState<MetricType | null>(null);
    const [batteryHistory, setBatteryHistory] = useState<BatterySnap[]>([]);
    const [drainRatePerHour, setDrainRatePerHour] = useState<number | null>(null);
    const prevCompletedCountRef = useRef<number>(completedIds.size);

    const [vitalsHistory, setVitalsHistory] = useState<VitalsSnapshot[]>([]);
    const [realScoreHistory, setRealScoreHistory] = useState<{ score: number; ts: number }[] | null>(null);
    const chartScrollRef = useRef<ScrollView>(null);
    const { width: screenW } = useWindowDimensions();
    // matches hero card: 16 HPAD × 2 + 20 card padding × 2 = 72
    const chartWidth = screenW - 72;

    // ── Person switcher (who's being viewed) ───────────────
    const [circleMembers, setCircleMembers] = useState<CircleMember[]>([]);
    const [selectedMemberIdx, setSelectedMemberIdx] = useState(0);
    const [memberDropdownOpen, setMemberDropdownOpen] = useState(false);

    useEffect(() => {
        const orgId = activeMembership?.org_id;
        if (!orgId) return;
        getCircleMembers(orgId).then(members => {
            setCircleMembers(members);
            const myId = authState.responderProfile?.id;
            const myIdx = myId ? members.findIndex(m => m.user_id === myId) : -1;
            setSelectedMemberIdx(myIdx >= 0 ? myIdx : 0);
        }).catch((e) => console.error('[SafeWellbeing] Failed to fetch circle members:', e));
    }, [activeMembership?.org_id, authState.responderProfile?.id]);

    const activeCircleMember = circleMembers[selectedMemberIdx] ?? null;
    const isViewingSelf = !activeCircleMember || activeCircleMember.user_id === authState.responderProfile?.id;
    const displayName = isViewingSelf ? authState.responderProfile?.name : activeCircleMember?.name;

    const [selfProfilePicture, setSelfProfilePicture] = useState<string | null>(null);
    useEffect(() => {
        apiRequest<any>('/users/me').then(res => {
            const picture = (res as any)?.profile_picture ?? (res as any)?.data?.profile_picture;
            if (picture) setSelfProfilePicture(picture);
        }).catch((e) => console.warn('[SafeWellbeing] Failed to fetch /users/me:', e));
    }, []);
    const displayPhotoUri = profileImageUri(isViewingSelf ? selfProfilePicture : activeCircleMember?.profile_picture);

    // A viewed member's last-synced vitals + 7-day history (in place of this device's own
    // HealthKit reads, which only ever describe this phone, not a family member's).
    const [memberVitals, setMemberVitals] = useState<VitalsSnapshot | null>(null);
    const [memberVitalsHistory, setMemberVitalsHistory] = useState<VitalsSnapshot[]>([]);

    useEffect(() => {
        if (isViewingSelf) { setMemberVitals(null); setMemberVitalsHistory([]); return; }
        const userId = activeCircleMember?.user_id;
        if (!userId) { setMemberVitals(null); setMemberVitalsHistory([]); return; }
        let active = true;

        getMemberVitalsLatest(userId)
            .then(snap => { if (active) setMemberVitals(snap); })
            .catch((e) => console.warn('[SafeWellbeing] getMemberVitalsLatest failed:', e));

        getMemberVitalsHistory(userId, '7d')
            .then(res => {
                if (!active) return;
                setMemberVitalsHistory((res as any)?.snapshots ?? []);
            })
            .catch((e) => console.warn('[SafeWellbeing] getMemberVitalsHistory failed:', e));

        return () => { active = false; };
    }, [isViewingSelf, activeCircleMember?.user_id]);

    // Charts below read from whichever history belongs to the person being viewed.
    const effectiveVitalsHistory = isViewingSelf ? vitalsHistory : memberVitalsHistory;

    useEffect(() => {
        let active = true;
        getMyVitalsHistory('7d').then(res => {
            if (!active) return;
            const snaps: VitalsSnapshot[] = (res as any)?.snapshots ?? [];
            if (snaps.length > 0) setVitalsHistory(snaps);
        }).catch((e) => console.warn('[SafeWellbeing] getMyVitalsHistory failed:', e));
        return () => { active = false; };
    }, []);

    useEffect(() => {
        let active = true;
        getActiveSessionId().then(sessionId => {
            if (!sessionId || !active) return;
            apiRequest<any>(`/monitoring/sessions/${sessionId}/score-history?limit=24`)
                .then(res => {
                    if (!active) return;
                    const snaps: any[] = Array.isArray(res) ? res : ((res as any)?.data ?? []);
                    if (snaps.length < 2) return;
                    const points = snaps
                        .sort((a, b) => new Date(a.recorded_at ?? a.timestamp ?? 0).getTime() - new Date(b.recorded_at ?? b.timestamp ?? 0).getTime())
                        .map(s => ({
                            score: Math.max(20, Math.min(100, Math.round(s.score ?? s.safe_score ?? 0))),
                            ts: new Date(s.recorded_at ?? s.timestamp ?? 0).getTime(),
                        }))
                        .filter(p => p.score > 0);
                    if (points.length >= 2) setRealScoreHistory(points);
                })
                .catch((e) => console.warn('[SafeWellbeing] Failed to fetch score history:', e));
        });
        return () => { active = false; };
    }, []);

    const realHeartRateHourly = useMemo<(number | null)[] | undefined>(() => {
        const since = Date.now() - 24 * 3_600_000;
        const pts = effectiveVitalsHistory
            .filter(s => new Date(s.recorded_at).getTime() >= since && s.vitals?.heart_rate_bpm != null)
            .map(s => ({ ts: new Date(s.recorded_at).getTime(), val: s.vitals.heart_rate_bpm as number }));
        if (pts.length === 0) return undefined;
        return buildRollingHourly(pts);
    }, [effectiveVitalsHistory]);

    const realSpo2Hourly = useMemo<(number | null)[] | undefined>(() => {
        const since = Date.now() - 24 * 3_600_000;
        const pts = effectiveVitalsHistory
            .filter(s => new Date(s.recorded_at).getTime() >= since && s.vitals?.spo2_pct != null)
            .map(s => ({ ts: new Date(s.recorded_at).getTime(), val: s.vitals.spo2_pct as number }));
        if (pts.length === 0) return undefined;
        return buildRollingHourly(pts);
    }, [effectiveVitalsHistory]);

    const realStepsHourly = useMemo<(number | null)[] | undefined>(() => {
        const since = Date.now() - 24 * 3_600_000;
        const pts = effectiveVitalsHistory
            .filter(s => new Date(s.recorded_at).getTime() >= since && s.vitals?.steps != null)
            .map(s => ({ ts: new Date(s.recorded_at).getTime(), val: s.vitals.steps as number }));
        if (pts.length === 0) return undefined;
        return buildRollingHourly(pts);
    }, [effectiveVitalsHistory]);

    const realChartData = useMemo(() => {
        const since = Date.now() - 24 * 3_600_000;
        const recent = effectiveVitalsHistory.filter(s => new Date(s.recorded_at).getTime() >= since);
        if (recent.length === 0) return {};

        const curH = new Date().getHours();
        const hourLabels = Array.from({ length: 24 }, (_, i) => {
            if (i === 23) return 'Now';
            if (i % 6 !== 0) return '';
            const hr = (curH - (23 - i) + 24) % 24;
            if (hr === 0) return '12a';
            if (hr === 12) return '12p';
            return hr < 12 ? `${hr}a` : `${hr - 12}p`;
        });

        function toHourly(fn: (s: VitalsSnapshot) => number | null): { days: string[]; values: (number | null)[] } {
            const values: (number | null)[] = Array.from({ length: 24 }, (_, i) => {
                const hr = (curH - (23 - i) + 24) % 24;
                const bucket = recent.filter(s => new Date(s.recorded_at).getHours() === hr).map(s => fn(s)).filter((v): v is number => v != null);
                return bucket.length > 0 ? Math.round(bucket.reduce((a, b) => a + b, 0) / bucket.length) : null;
            });
            return { days: hourLabels, values };
        }

        return {
            safeScore: toHourly(s => s.wellbeing?.score ?? null),
            heartRate: toHourly(s => s.vitals?.heart_rate_bpm ?? null),
            spo2:      toHourly(s => s.vitals?.spo2_pct ?? null),
            steps:     toHourly(s => s.vitals?.steps ?? null),
            sleep:     toHourly(s => s.vitals?.sleep_minutes != null ? Math.round(s.vitals.sleep_minutes / 60 * 10) / 10 : null),
        } as Partial<Record<MetricType, { days: string[]; values: (number | null)[] }>>;
    }, [effectiveVitalsHistory]);

    // Prefer the dedicated score-history endpoint for the safeScore modal chart
    const effectiveChartData = useMemo(() => {
        if (!realScoreHistory || realScoreHistory.length < 2) return realChartData;
        const curH = new Date().getHours();
        const hourLabels = Array.from({ length: 24 }, (_, i) => {
            if (i === 23) return 'Now';
            if (i % 6 !== 0) return '';
            const hr = (curH - (23 - i) + 24) % 24;
            if (hr === 0) return '12a';
            if (hr === 12) return '12p';
            return hr < 12 ? `${hr}a` : `${hr - 12}p`;
        });
        const since = Date.now() - 24 * 3_600_000;
        const values: (number | null)[] = Array.from({ length: 24 }, (_, i) => {
            const hr = (curH - (23 - i) + 24) % 24;
            const bucket = realScoreHistory.filter(p => p.ts >= since && new Date(p.ts).getHours() === hr);
            if (bucket.length === 0) return null;
            return Math.round(bucket.reduce((a, b) => a + b.score, 0) / bucket.length);
        });
        return { ...realChartData, safeScore: { days: hourLabels, values } };
    }, [realScoreHistory, realChartData]);

    useFocusEffect(useCallback(() => {
        let active = true;
        getHealthMetrics().then(h => active && setSelfHealth(h));
        return () => { active = false; };
    }, []));

    useEffect(() => {
        let active = true;
        Promise.all([
            DeviceInfo.getBatteryLevel(),
            DeviceInfo.isBatteryCharging(),
            NetInfo.fetch(),
        ]).then(([level, charging, net]) => {
            if (!active) return;
            setSelfDevice({
                batteryLevel:   level,
                isCharging:     charging,
                connectionType: (net.type === 'wifi' || net.type === 'cellular') ? net.type : 'unknown',
                isConnected:    net.isConnected ?? false,
            });
        }).catch((e) => console.warn('[SafeWellbeing] Failed to read device/network status:', e));
        return () => { active = false; };
    }, []);

    // Record a battery snapshot whenever device info loads, then recompute drain rate.
    // Always this device's own battery, regardless of who's being viewed below.
    useEffect(() => {
        if (!selfDevice) return;
        const snap: BatterySnap = {
            pct:        Math.round(selfDevice.batteryLevel * 100),
            isCharging: selfDevice.isCharging,
            ts:         Date.now(),
        };
        recordBatterySnap(snap).then(hist => {
            setBatteryHistory(hist);
            setDrainRatePerHour(computeDrainRatePerHour(hist));
        }).catch(() => {});
    }, [selfDevice]);

    const selfWellbeing = useMemo(() => computeWellbeingFull(items, selfHealth, selfDevice), [items, selfHealth, selfDevice]);

    // What the rest of this screen actually renders: this device's own live data while
    // viewing self, or a snapshot of the selected family member's last-synced data otherwise.
    // Member wellbeing is never recomputed here (no access to their routine/device state) —
    // it's their own already-computed score, falling back to whatever summary the circle
    // member list already carries (active session / last heartbeat) before their first
    // vitals snapshot loads.
    const health: HealthMetrics | null = isViewingSelf ? selfHealth : healthFromSnapshot(memberVitals);
    const device: DeviceMetrics | null = isViewingSelf ? selfDevice : deviceFromSnapshot(memberVitals);
    const wellbeing: WellbeingResult = isViewingSelf
        ? selfWellbeing
        : (wellbeingFromSnapshot(memberVitals) ?? {
            score:     activeCircleMember?.active_session?.safety_score?.score ?? activeCircleMember?.last_heartbeat?.safe_score ?? 0,
            band:      bandFor(activeCircleMember?.active_session?.safety_score?.score ?? activeCircleMember?.last_heartbeat?.safe_score ?? 0),
            completed: 0,
            total:     0,
        });
    const scoreColor = bandColor(wellbeing.band);
    const scoreBand  = bandLabel(wellbeing.band);

    // Real submitted snapshots (already fetched for the metric detail charts below), rolled
    // up into the same last-24h/one-slot-per-hour buckets as realHeartRateHourly etc. above
    // and the detail modal's realChartData.safeScore — a second real source for the overview
    // chart, used when there's no active monitoring session (the score-history endpoint above
    // only returns data for one). Bucketing it the same way the detail chart does is what
    // keeps the two in agreement instead of one dumping every raw snapshot across 7 days
    // (mostly older/off-peak values) while the other shows just the real last-24h trend.
    const vitalsScoreHourly = useMemo<(number | null)[] | undefined>(() => {
        const since = Date.now() - 24 * 3_600_000;
        const pts = effectiveVitalsHistory
            .filter(s => new Date(s.recorded_at).getTime() >= since && s.wellbeing?.score != null)
            .map(s => ({ ts: new Date(s.recorded_at).getTime(), val: s.wellbeing.score as number }));
        if (pts.length === 0) return undefined;
        return buildRollingHourly(pts);
    }, [effectiveVitalsHistory]);

    const vitalsScoreHistory = useMemo(() => {
        if (!vitalsScoreHourly) return [];
        const nowTs = Date.now();
        return vitalsScoreHourly
            .map((score, i) => score == null ? null : { score, ts: nowTs - (23 - i) * 3_600_000 })
            .filter((p): p is { score: number; ts: number } => p != null);
    }, [vitalsScoreHourly]);

    // Prefer real history (session-based, then vitals-history-based); with fewer than two
    // real points there's nothing to chart a trend from, so show just the single live score
    // rather than fabricating a plausible-looking 24h trend around it. The active-session
    // score history is always this device's own session, so it's only relevant while
    // viewing self.
    const rawScorePoints = (isViewingSelf ? realScoreHistory : null)
        ?? (vitalsScoreHistory.length >= 2 ? vitalsScoreHistory : [{ score: wellbeing.score, ts: Date.now() }]);
    // The rightmost bar ("now") is whatever the last synced snapshot happened to report, which
    // can lag the live score above by up to the 30-minute sync cooldown — force it to match so
    // the headline number and the chart never visibly disagree about the current score.
    const scorePoints = rawScorePoints.map((p, i) =>
        i === rawScorePoints.length - 1 ? { ...p, score: wellbeing.score } : p);
    const scoreValues     = scorePoints.map(p => p.score);
    const scoreTimestamps = scorePoints.map(p => p.ts);

    // ── Vitals sync ───────────────────────────────────────
    // Always submits THIS device's own self* data — never runs against, or on behalf of,
    // whichever family member is currently being viewed below.
    const syncVitals = useCallback(async () => {
        if (!selfHealth) return;
        try {
            const lastSyncStr = await AsyncStorage.getItem(VITALS_LAST_SYNC_KEY);
            if (lastSyncStr && Date.now() - Number(lastSyncStr) < VITALS_SYNC_COOLDOWN_MS) return;
        } catch { /* non-fatal */ }

        try {
            const sessionId = await getActiveSessionId();
            const wb = computeWellbeingFull(items, selfHealth, selfDevice);
            await submitVitals({
                recorded_at: new Date().toISOString(),
                source: selfHealth.source,
                vitals: {
                    heart_rate_bpm:    selfHealth.heartRateBpm,
                    spo2_pct:          selfHealth.spo2,
                    steps:             selfHealth.steps,
                    steps_goal:        selfHealth.stepsGoal,
                    sleep_minutes:     selfHealth.sleepMinutes,
                    sleep_deep_minutes: selfHealth.sleepDeepMinutes,
                    sleep_rem_minutes:  selfHealth.sleepRemMinutes,
                    sleep_bedtime:     selfHealth.sleepBedtime,
                    sleep_wakeup:      selfHealth.sleepWakeup,
                },
                ...(selfDevice ? {
                    device: {
                        battery_pct:     Math.max(1, Math.round(selfDevice.batteryLevel * 100)),
                        is_charging:     selfDevice.isCharging,
                        connection_type: selfDevice.connectionType,
                        is_connected:    selfDevice.isConnected,
                    },
                } : {}),
                wellbeing: {
                    score:             wb.score,
                    band:              wb.band,
                    routine_completed: wb.completed,
                    routine_total:     wb.total,
                    breakdown: {
                        routine_pct:    wb.breakdown?.routineAdherence ?? 0,
                        heart_rate_risk: wb.breakdown?.heartRateRisk  ?? 0,
                        activity_risk:  wb.breakdown?.activityRisk    ?? 0,
                        battery_risk:   wb.breakdown?.batteryRisk     ?? 0,
                        network_risk:   wb.breakdown?.networkRisk     ?? 0,
                        condition_base: wb.breakdown?.conditionBase   ?? 0,
                        acute_gate:     wb.breakdown?.acuteGate       ?? 1,
                    },
                },
                ...(sessionId ? { session_id: sessionId } : {}),
            });
            await AsyncStorage.setItem(VITALS_LAST_SYNC_KEY, String(Date.now()));
        } catch (e) {
            // non-fatal: UI is driven by local data
            console.warn('[SafeWellbeing] syncVitals failed:', e);
        }
    }, [selfHealth, selfDevice, items]);

    // Sync on mount once health + device are ready
    useEffect(() => {
        if (selfHealth && selfDevice) syncVitals();
    }, [selfHealth, selfDevice, syncVitals]);

    // Force-sync immediately when a routine item is completed (bypass cooldown)
    useEffect(() => {
        const current = completedIds.size;
        if (current > prevCompletedCountRef.current && selfHealth) {
            AsyncStorage.removeItem(VITALS_LAST_SYNC_KEY).finally(() => syncVitals());
        }
        prevCompletedCountRef.current = current;
    }, [completedIds, selfHealth, syncVitals]);

    // Layout
    const HPAD  = 16;

    const stepsGoal = health?.stepsGoal ?? 5000;
    const steps     = health?.steps ?? 0;
    const stepsPct  = Math.min(1, steps / stepsGoal);

    const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

    // Real hourly arrays: value at current hour (last slot of the rolling window), null elsewhere (no mock data)
    const makeHourly = (value: number): (number | null)[] => {
        const a = new Array<number | null>(24).fill(null);
        a[23] = value;
        return a;
    };
    const stepsHourly = makeHourly(health?.steps ?? 0);
    const spo2Hourly  = makeHourly(health?.spo2  ?? 0);
    const realSignalQuality = !device ? 0 : !device.isConnected ? 0
        : device.connectionType === 'cellular' ? 70
        : device.connectionType === 'wifi'      ? 70
        : 0;
    const signalHourly = makeHourly(realSignalQuality);

    return (
        <SafeAreaView style={[SS.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ────────────────────────────────── */}
            <View style={[SS.header, { borderBottomColor: T.border }]}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ bottom: 12, left: 12, right: 12 }}
                    style={SS.backBtn}>
                    <Icon name="arrow-back" size={24} color={T.icon} />
                </TouchableOpacity>
                <View style={SS.headerMid}>
                    {/* <Text style={[SS.headerTitle, { color: T.text }]}>Safe & Wellbeing</Text> */}
                    {circleMembers.length > 1 ? (
                        <TouchableOpacity
                            style={SS.headerPersonRow}
                            activeOpacity={0.65}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            onPress={() => setMemberDropdownOpen(o => !o)}>
                            <View style={[SS.headerAvatar, { backgroundColor: AVATAR_COLORS[selectedMemberIdx % AVATAR_COLORS.length] }]}>
                                {displayPhotoUri
                                    ? <Image source={{ uri: displayPhotoUri }} style={SS.headerAvatarImg} />
                                    : <Text style={SS.headerAvatarTxt}>{displayName?.[0] ?? '?'}</Text>}
                            </View>
                            <Text style={[SS.headerSub, { color: T.textSec }]} numberOfLines={1}>
                                {displayName}
                            </Text>
                            <Icon
                                name={memberDropdownOpen ? 'keyboard-arrow-up' : 'keyboard-arrow-down'}
                                size={15}
                                color={T.textSec}
                            />
                        </TouchableOpacity>
                    ) : (
                        <View style={SS.headerPersonRow}>
                            <View style={[SS.headerAvatar, { backgroundColor: AVATAR_COLORS[0] }]}>
                                {displayPhotoUri
                                    ? <Image source={{ uri: displayPhotoUri }} style={SS.headerAvatarImg} />
                                    : <Text style={SS.headerAvatarTxt}>{displayName?.[0] ?? '?'}</Text>}
                            </View>
                            <Text style={[SS.headerSub, { color: T.textSec }]}>{displayName}</Text>
                        </View>
                    )}
                </View>
                <View style={{ width: 40 }} />
            </View>

            {/* ── Person switcher dropdown ──────────────── */}
            <Modal
                transparent
                visible={memberDropdownOpen}
                animationType="fade"
                onRequestClose={() => setMemberDropdownOpen(false)}>
                <TouchableOpacity
                    style={StyleSheet.absoluteFill}
                    activeOpacity={1}
                    onPress={() => setMemberDropdownOpen(false)}
                />
                <View style={[
                    SS.memberDropdownPanel,
                    {
                        top: insets.top + 62,
                        backgroundColor: T.card,
                        borderColor: T.border,
                        shadowOpacity: mode === 'light' ? 0.12 : 0.5,
                    },
                ]}>
                    {circleMembers.map((m, i) => {
                        const isActive = i === selectedMemberIdx;
                        const photoUri = profileImageUri(m.profile_picture);
                        return (
                            <TouchableOpacity
                                key={m.user_id}
                                style={[
                                    SS.memberDropdownItem,
                                    isActive && { backgroundColor: T.blue + '18' },
                                    i < circleMembers.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border },
                                ]}
                                activeOpacity={0.7}
                                onPress={() => { setSelectedMemberIdx(i); setMemberDropdownOpen(false); }}>
                                <View style={[SS.memberDropdownAvatar, { backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length] }]}>
                                    {photoUri
                                        ? <Image source={{ uri: photoUri }} style={SS.memberDropdownAvatarImg} />
                                        : <Text style={SS.memberDropdownAvatarTxt}>{m.name[0]}</Text>}
                                </View>
                                <Text style={[SS.memberDropdownName, { color: T.text }]} numberOfLines={1}>{m.name}</Text>
                                {isActive && <Icon name="check" size={16} color={T.blue} />}
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </Modal>

            <ScrollView
                contentContainerStyle={[SS.scroll, { paddingHorizontal: HPAD, paddingBottom: insets.bottom + 40 }]}
                showsVerticalScrollIndicator={false}>

                {/* ── Wellbeing Hero ─────────────────────── */}
                <TouchableOpacity
                    activeOpacity={0.75}
                    onPress={() => setSelectedMetric('safeScore')}
                    style={[SS.heroCard, { backgroundColor: T.card, borderColor: scoreColor + '30' }]}>
                    <View style={SS.heroTopRow}>
                        <Text style={[SS.heroScoreLabel, { color: T.textSec }]}>Safe Score</Text>
                        <View style={[SS.heroBandPill, { backgroundColor: scoreColor + '18' }]}>
                            <View style={[SS.heroBandDot, { backgroundColor: scoreColor }]} />
                            <Text style={[SS.heroBandTxt, { color: scoreColor }]}>{scoreBand}</Text>
                        </View>
                    </View>
                    <Text style={[SS.heroScoreNum, { color: scoreColor }]}>{wellbeing.score}</Text>

                    {/* Score trend – past 24 hours */}
                    <View style={[SS.heroSep, { backgroundColor: T.border }]} />
                    <Text style={[SS.heroChartLabel, { color: T.textSec }]}>Past 24 hours</Text>
                    <ScrollView
                        ref={chartScrollRef}
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        onContentSizeChange={() =>
                            chartScrollRef.current?.scrollToEnd({ animated: false })
                        }>
                        <ScoreBarChart
                            scores={scoreValues}
                            timestamps={scoreTimestamps}
                            color={scoreColor}
                            width={chartWidth}
                            T={T}
                            visibleCount={8}
                        />
                    </ScrollView>
                </TouchableOpacity>

                {/* ── Health Vitals ──────────────────────── */}
                <SectionHeader
                    title="Health Vitals"
                    subtitle={health
                        ? `Synced ${formatSyncAgo(health.lastSync)} · ${healthSourceLabel(health.source)}`
                        : 'Syncing…'}
                    T={T}
                />

                {health ? (
                    <>
                        {/* Heart Rate */}
                        <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() => setSelectedMetric('heartRate')}
                            style={[SS.vitalCard, { backgroundColor: T.card, borderColor: T.border }]}>
                            <View style={SS.cardHeaderRow}>
                                <View style={[SS.cardIconBox, { backgroundColor: T.redSoft }]}>
                                    <Icon name="favorite" size={15} color={T.red} />
                                </View>
                                <Text style={[SS.cardEyebrow, { color: T.textSec }]}>RESTING HEART RATE</Text>
                                <View style={{ flex: 1 }} />
                                <StatusBadge
                                    label={health.heartRateBpm < 60 ? 'Low' : health.heartRateBpm <= 100 ? 'Normal' : health.heartRateBpm <= 120 ? 'Elevated' : 'High'}
                                    color={health.heartRateBpm < 60 ? T.amber : health.heartRateBpm <= 100 ? T.green : health.heartRateBpm <= 120 ? T.amber : T.red}
                                />
                            </View>
                            <View style={SS.hrBody}>
                                <View style={SS.hrLeft}>
                                    <Text style={[SS.hrNum, { color: T.text }]}>{health.heartRateBpm}</Text>
                                    <Text style={[SS.hrUnit, { color: T.textSec }]}>BPM</Text>
                                    <Text style={[SS.hrRange, { color: T.textDim }]}>60–80 range</Text>
                                </View>
                                <InlineBarChart values={realHeartRateHourly ?? makeHourly(health.heartRateBpm)} color={T.red} bgColor={T.redSoft} T={T} />
                            </View>
                        </TouchableOpacity>

                        {/* Steps */}
                        <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() => setSelectedMetric('steps')}
                            style={[SS.vitalCard, { backgroundColor: T.card, borderColor: T.border }]}>
                            <View style={SS.cardHeaderRow}>
                                <View style={[SS.cardIconBox, { backgroundColor: T.amberSoft }]}>
                                    <Icon name="directions-walk" size={15} color={T.amber} />
                                </View>
                                <Text style={[SS.cardEyebrow, { color: T.textSec }]}>STEPS TODAY</Text>
                                <View style={{ flex: 1 }} />
                                <StatusBadge label={`${Math.round(stepsPct * 100)}%`} color={T.amber} />
                            </View>
                            <View style={SS.hrBody}>
                                <View style={SS.hrLeft}>
                                    <Text style={[SS.hrNum, { color: T.text }]}>
                                        {steps >= 1000 ? `${(steps / 1000).toFixed(1)}k` : String(steps)}
                                    </Text>
                                    <Text style={[SS.hrUnit, { color: T.textSec }]}>steps</Text>
                                    <Text style={[SS.hrRange, { color: T.textDim }]}>
                                        {'/ '}{stepsGoal >= 1000 ? `${(stepsGoal / 1000).toFixed(0)}k` : stepsGoal} goal
                                    </Text>
                                </View>
                                <InlineBarChart values={realStepsHourly ?? stepsHourly} color={T.amber} bgColor={T.amberSoft} T={T} />
                            </View>
                        </TouchableOpacity>

                        {/* Blood Oxygen */}
                        <TouchableOpacity
                            activeOpacity={0.75}
                            onPress={() => setSelectedMetric('spo2')}
                            style={[SS.vitalCard, { backgroundColor: T.card, borderColor: T.border }]}>
                            <View style={SS.cardHeaderRow}>
                                <View style={[SS.cardIconBox, { backgroundColor: T.blueSoft }]}>
                                    <Icon name="air" size={15} color={T.blue} />
                                </View>
                                <Text style={[SS.cardEyebrow, { color: T.textSec }]}>BLOOD OXYGEN</Text>
                                <View style={{ flex: 1 }} />
                                <StatusBadge
                                    label={health.spo2 >= 97 ? 'Optimal' : health.spo2 >= 95 ? 'Normal' : health.spo2 >= 92 ? 'Low' : 'Critical'}
                                    color={health.spo2 >= 97 ? T.blue : health.spo2 >= 95 ? T.green : health.spo2 >= 92 ? T.amber : T.red}
                                />
                            </View>
                            <View style={SS.hrBody}>
                                <View style={SS.hrLeft}>
                                    <Text style={[SS.hrNum, { color: T.text }]}>{health.spo2}</Text>
                                    <Text style={[SS.hrUnit, { color: T.textSec }]}>% SpO₂</Text>
                                    <Text style={[SS.hrRange, { color: T.textDim }]}>95–100 range</Text>
                                </View>
                                <InlineBarChart values={realSpo2Hourly ?? spo2Hourly} color={T.blue} bgColor={T.blueSoft} T={T} />
                            </View>
                        </TouchableOpacity>

                        {/* Phone Battery % */}
                        {(() => {
                            // DeviceInfo.getBatteryLevel() returns -1 on the simulator (and potentially
                            // other "unavailable" cases) instead of a real 0-1 reading — treat that as
                            // unknown (falls through to the loading state below) rather than a literal
                            // negative percentage.
                            const pct = device && device.batteryLevel >= 0 ? Math.round(device.batteryLevel * 100) : null;
                            const charging = device?.isCharging ?? false;
                            const batColor = pct == null ? T.textSec : pct >= 50 ? T.green : pct >= 20 ? T.amber : T.red;
                            const batIcon  = charging ? 'battery-charging-full' : pct != null && pct < 20 ? 'battery-alert' : 'battery-full';
                            const batLabel = charging ? 'Charging' : pct != null ? (pct >= 50 ? 'Good' : pct >= 20 ? 'Low' : 'Critical') : '—';
                            // Drain rate/hourly trend are tracked from this device's own battery history —
                            // meaningless for a family member's phone, so only used while viewing self.
                            const timeLeftHrs = isViewingSelf && !charging && pct != null && drainRatePerHour && drainRatePerHour > 0
                                ? pct / drainRatePerHour : null;
                            const hourlyTrend = isViewingSelf && pct != null && batteryHistory.length >= 3
                                ? buildHourlyBatteryTrend(batteryHistory, pct)
                                : makeHourly(pct ?? 0);
                            return (
                                <View style={[SS.vitalCard, { backgroundColor: T.card, borderColor: T.border }]}>
                                    <View style={SS.cardHeaderRow}>
                                        <View style={[SS.cardIconBox, { backgroundColor: batColor + '22' }]}>
                                            <Icon name={batIcon} size={15} color={batColor} />
                                        </View>
                                        <Text style={[SS.cardEyebrow, { color: T.textSec }]}>PHONE BATTERY %</Text>
                                        <View style={{ flex: 1 }} />
                                        {pct != null && <StatusBadge label={batLabel} color={batColor} />}
                                    </View>
                                    {pct != null ? (
                                        <View style={SS.hrBody}>
                                            <View style={SS.hrLeft}>
                                                <Text style={[SS.hrNum, { color: T.text }]}>{pct}</Text>
                                                <Text style={[SS.hrUnit, { color: T.textSec }]}>%</Text>
                                                <Text style={[SS.hrRange, { color: T.textDim }]}>
                                                    {charging
                                                        ? 'Charging'
                                                        : timeLeftHrs != null
                                                            ? `~${formatTimeLeft(timeLeftHrs)} left`
                                                            : 'Calculating…'}
                                                </Text>
                                            </View>
                                            <InlineBarChart values={hourlyTrend} color={batColor} bgColor={batColor + '22'} T={T} />
                                        </View>
                                    ) : (
                                        <ActivityIndicator size="small" color={T.textSec} style={{ marginTop: 8 }} />
                                    )}
                                </View>
                            );
                        })()}


                        {/* Signal */}
                        {(() => {
                            const type       = device?.connectionType ?? 'unknown';
                            const connected  = device?.isConnected ?? false;
                            const hasCellular = connected && type === 'cellular';
                            const wifiOnly    = connected && type === 'wifi';
                            const conColor   = !device ? T.textSec : hasCellular ? T.green : wifiOnly ? T.amber : T.red;
                            const conIcon    = hasCellular ? 'signal-cellular-4-bar' : !connected ? 'signal-cellular-off' : 'signal-cellular-connected-no-internet-4-bar';
                            const conType    = hasCellular ? 'Cellular' : wifiOnly ? 'Wi-Fi' : '—';
                            const conBadge   = !device ? 'Unknown' : hasCellular ? 'Cellular' : wifiOnly ? 'Wi-Fi' : 'No Cellular';
                            const sigQuality = realSignalQuality;
                            return (
                                <View style={[SS.vitalCard, { backgroundColor: T.card, borderColor: T.border }]}>
                                    <View style={SS.cardHeaderRow}>
                                        <View style={[SS.cardIconBox, { backgroundColor: conColor + '22' }]}>
                                            <Icon name={conIcon} size={15} color={conColor} />
                                        </View>
                                        <Text style={[SS.cardEyebrow, { color: T.textSec }]}>CELLULAR SIGNAL</Text>
                                        <View style={{ flex: 1 }} />
                                        {device && <StatusBadge label={conBadge} color={conColor} />}
                                    </View>
                                    {device ? (
                                        <View style={SS.hrBody}>
                                            <View style={SS.hrLeft}>
                                                <Text style={[SS.hrNum, { color: T.text }, conType == 'Wi-Fi' && { fontSize: 36 }]}>{conType == 'Wi-Fi' ? 'Wi-Fi' : sigQuality}</Text>
                                                <Text style={[SS.hrUnit, { color: T.textSec }]}>% signal</Text>
                                                <Text style={[SS.hrRange, { color: T.textDim }]}>{conType}</Text>
                                            </View>
                                            <InlineBarChart values={signalHourly} color={conColor} bgColor={conColor + '22'} T={T} />
                                        </View>
                                    ) : (
                                        <ActivityIndicator size="small" color={T.textSec} style={{ marginTop: 8 }} />
                                    )}
                                </View>
                            );
                        })()}
                    </>
                ) : (
                    <View style={[SS.loadingCard, { backgroundColor: T.card, borderColor: T.border }]}>
                        <ActivityIndicator color={scoreColor} size="small" />
                        <Text style={[SS.loadingTxt, { color: T.textSec }]}>Syncing health data…</Text>
                    </View>
                )}

                {/* ── Today's Routine ────────────────────── */}
                {/* <SectionHeader
                    title="Today's Routine"
                    subtitle={`${wellbeing.completed} of ${wellbeing.total} completed`}
                    T={T}
                /> */}

                {/* Category completion pills */}
                {/* <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={SS.pillsRow}
                    style={SS.pillsScroll}>
                    {(Object.keys(CATEGORY_META) as Array<keyof typeof CATEGORY_META>).map(cat => {
                        const meta = CATEGORY_META[cat];
                        const catItems = items.filter(i => i.category === cat);
                        if (catItems.length === 0) return null;
                        const done = catItems.filter(i => i.completed).length;
                        const allDone = done === catItems.length;
                        return (
                            <View
                                key={cat}
                                style={[SS.categoryPill, {
                                    backgroundColor: meta.color + '14',
                                    borderColor: allDone ? meta.color + '60' : meta.color + '30',
                                }]}>
                                <Icon name={meta.icon} size={13} color={meta.color} />
                                <Text style={[SS.pillLabel, { color: meta.color }]}>{meta.label}</Text>
                                <View style={[SS.pillBadge, { backgroundColor: allDone ? meta.color : meta.color + '30' }]}>
                                    <Text style={[SS.pillBadgeTxt, { color: allDone ? '#FFF' : meta.color }]}>
                                        {done}/{catItems.length}
                                    </Text>
                                </View>
                            </View>
                        );
                    })}
                </ScrollView> */}

                {/* Routine items */}
                {/* <View style={[SS.routineCard, { backgroundColor: T.card, borderColor: T.border }]}>
                    {items.map((item, idx) => (
                        <View
                            key={item.id}
                            style={idx < items.length - 1
                                ? { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }
                                : undefined}>
                            <RoutineRow item={item} T={T} />
                        </View>
                    ))}
                </View> */}

            </ScrollView>

            <MetricDetailModal
                metric={selectedMetric}
                visible={selectedMetric !== null}
                onClose={() => setSelectedMetric(null)}
                T={T}
                health={health}
                routineItems={isViewingSelf ? items : []}
                wellbeingScore={wellbeing.score}
                personName={displayName}
                realChartData={realChartData}
                wellbeingBreakdown={wellbeing.breakdown}
            />
        </SafeAreaView>
    );
}

// ── Styles ────────────────────────────────────────────────
const SS = StyleSheet.create({
    root: { flex: 1 },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    backBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerMid: {
        flex: 1,
        alignItems: 'center',
    },
    headerTitle: {
        fontSize: 17,
        fontWeight: '700',
    },
    headerSub: {
        fontSize: 14,
        marginTop: 2,
    },
    headerPersonRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        // marginTop: 2,
    },
    headerAvatar: {
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerAvatarImg: { width: 18, height: 18, borderRadius: 9 },
    headerAvatarTxt: { color: '#FFF', fontSize: 9, fontWeight: '700' },

    memberDropdownPanel: {
        position: 'absolute',
        left: 20,
        right: 20,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowRadius: 12,
    },
    memberDropdownItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
    },
    memberDropdownAvatar: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    memberDropdownAvatarImg: { width: 32, height: 32, borderRadius: 16 },
    memberDropdownAvatarTxt: { color: '#FFF', fontSize: 13, fontWeight: '700' },
    memberDropdownName: { flex: 1, fontSize: 15, fontWeight: '600' },

    scroll: { paddingTop: 16 },

    // ── Hero card
    heroCard: {
        borderRadius: 22,
        borderWidth: 1.5,
        padding: 20,
        marginBottom: 26,
    },
    heroTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    heroScoreLabel: {
        fontSize: 14,
        fontWeight: '600',
    },
    heroScoreNum: {
        fontSize: 52,
        fontWeight: '800',
        letterSpacing: -1,
        lineHeight: 56,
    },
    heroBandPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 5,
        alignSelf: 'flex-start',
    },
    heroBandDot: { width: 6, height: 6, borderRadius: 3 },
    heroBandTxt: { fontSize: 12, fontWeight: '700', letterSpacing: 0.2 },
    heroLabel: {
        fontSize: 20,
        fontWeight: '700',
        lineHeight: 24,
    },
    heroStats: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    heroStatItem: { alignItems: 'center', gap: 2 },
    heroStatNum:  { fontSize: 18, fontWeight: '800' },
    heroStatLabel: { fontSize: 10, fontWeight: '500' },
    heroStatDivider: { width: StyleSheet.hairlineWidth, height: 24 },
    heroSep: {
        height: StyleSheet.hairlineWidth,
        marginHorizontal: -20,
        marginTop: 16,
        marginBottom: 10,
    },
    heroChartLabel: {
        fontSize: 11,
        fontWeight: '600',
        marginBottom: 6,
    },

    // ── Section header
    sectionHeader: { marginBottom: 12 },
    sectionTitle: { fontSize: 17, fontWeight: '700' },
    sectionSub: { fontSize: 12, marginTop: 2 },

    // ── Vital card
    vitalCard: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 16,
        marginBottom: 12,
    },
    vitalCardHalf: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 16,
    },
    cardHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 14,
    },
    cardIconBox: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    cardEyebrow: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.8,
    },

    // ── Status badge
    badge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 20,
        paddingHorizontal: 8,
        paddingVertical: 3,
        alignSelf: 'flex-start',
    },
    badgeDot: { width: 5, height: 5, borderRadius: 3 },
    badgeTxt: { fontSize: 11, fontWeight: '700' },

    // ── Heart rate
    hrBody: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    hrLeft: { width: 100 },
    hrNum: {
        fontSize: 44,
        fontWeight: '800',
        letterSpacing: -1,
        lineHeight: 48,
    },
    hrUnit: { fontSize: 13, fontWeight: '600', marginTop: 2 },
    hrRange: { fontSize: 11, marginTop: 6 },
    hrEcgWrap: {
        flex: 1,
        borderRadius: 12,
        paddingVertical: 10,
        paddingHorizontal: 10,
        overflow: 'hidden',
    },

    // ── Half row
    halfRow: {
        flexDirection: 'row',
        gap: 10,
        marginBottom: 12,
    },

    // ── Arc gauge
    gaugeWrap: {
        alignItems: 'center',
        marginVertical: 6,
    },
    gaugeNum: {
        fontSize: 22,
        fontWeight: '800',
        letterSpacing: -0.5,
        textAlign: 'center',
    },
    gaugeLabel: {
        fontSize: 11,
        fontWeight: '500',
        marginTop: 1,
        textAlign: 'center',
    },

    // ── Temperature
    tempNumRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 2,
        marginBottom: 14,
    },
    tempNum: {
        fontSize: 36,
        fontWeight: '800',
        letterSpacing: -1,
    },
    tempDeg: {
        fontSize: 15,
        fontWeight: '600',
        marginBottom: 4,
    },
    thermTrack: {
        height: 8,
        borderRadius: 4,
        overflow: 'hidden',
    },
    thermFill: {
        height: '100%',
        borderRadius: 4,
    },
    thermLabels: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginTop: 5,
    },
    thermLabel: { fontSize: 10, fontWeight: '500' },

    // ── Sleep
    sleepTopRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        marginBottom: 18,
    },
    sleepNum: {
        fontSize: 34,
        fontWeight: '800',
        letterSpacing: -0.5,
    },
    sleepSubLabel: { fontSize: 12, fontWeight: '500', marginTop: 2 },
    sleepMiniStats: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    sleepMiniItem: { alignItems: 'center', gap: 3 },
    sleepMiniVal: { fontSize: 14, fontWeight: '700' },
    sleepMiniLabel: { fontSize: 11, fontWeight: '500' },
    sleepMiniDiv: { width: StyleSheet.hairlineWidth, height: 28 },
    sleepBar: {
        flexDirection: 'row',
        height: 10,
        borderRadius: 5,
        overflow: 'hidden',
        gap: 2,
    },
    stageLegend: {
        flexDirection: 'row',
        marginTop: 10,
        gap: 14,
        flexWrap: 'wrap',
    },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    legendDot: { width: 8, height: 8, borderRadius: 4 },
    legendLabel: { fontSize: 11, fontWeight: '500' },
    sleepTimeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 16,
        paddingTop: 14,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    sleepTimeItem: { flex: 1, alignItems: 'center', gap: 3 },
    sleepTimeLabel: { fontSize: 11, fontWeight: '500' },
    sleepTimeVal: { fontSize: 14, fontWeight: '700' },
    sleepTimeDivider: { width: StyleSheet.hairlineWidth, height: 32, marginHorizontal: 16 },

    // ── Steps
    stepsTopRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 6,
        marginBottom: 14,
    },
    stepsNum: {
        fontSize: 40,
        fontWeight: '800',
        letterSpacing: -1,
    },
    stepsGoalTxt: { fontSize: 14, fontWeight: '500', marginBottom: 4 },
    stepsTrack: {
        height: 10,
        borderRadius: 5,
        overflow: 'hidden',
        marginBottom: 8,
    },
    stepsFill: { height: '100%', borderRadius: 5 },
    stepsFooter: { flexDirection: 'row', justifyContent: 'space-between' },
    stepsPct: { fontSize: 12, fontWeight: '700' },
    stepsRemain: { fontSize: 12 },

    // ── Device cards
    deviceNumRow: {
        flexDirection: 'row',
        alignItems: 'baseline',
        gap: 3,
        marginBottom: 10,
    },
    deviceNum: {
        fontSize: 36,
        fontWeight: '800',
        letterSpacing: -1,
    },
    deviceUnit: {
        fontSize: 15,
        fontWeight: '600',
        marginBottom: 4,
    },

    // ── Loading
    loadingCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 20,
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        marginBottom: 12,
    },
    loadingTxt: { fontSize: 14 },

    // ── Score breakdown
    breakdownRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 14,
        marginBottom: 10,
    },
    breakdownLabelRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    breakdownLabel: { fontSize: 13, fontWeight: '600' },
    breakdownPct:   { fontSize: 13, fontWeight: '700' },

    // ── Bar chart
    barValLabel: { fontSize: 9, fontWeight: '600', marginBottom: 3, textAlign: 'center' },
    bar: { width: '72%' },
    barDayLabel: { fontSize: 10, marginTop: 5, textAlign: 'center' },

    // ── Metric detail modal
    modalBackdrop: {
        flex: 1,
        justifyContent: 'flex-end',
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    modalSheet: {
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingTop: 10,
        maxHeight: '85%',
    },
    modalHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        alignSelf: 'center',
        marginBottom: 14,
    },
    modalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 20,
        paddingBottom: 16,
    },
    modalTitle: { fontSize: 17, fontWeight: '700' },
    modalSub:   { fontSize: 12, marginTop: 2 },
    modalScroll: { paddingHorizontal: 20, paddingBottom: 48 },
    modalChartBox: {
        borderRadius: 16,
        padding: 16,
        marginBottom: 24,
    },

    // ── AI suggestions
    aiSectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        marginBottom: 12,
    },
    aiSectionTitle: { fontSize: 15, fontWeight: '700' },
    aiCard: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        borderRadius: 14,
        borderWidth: 1,
        padding: 14,
        marginBottom: 10,
        gap: 12,
    },
    aiAccent: { width: 3, borderRadius: 2, alignSelf: 'stretch', minHeight: 36 },
    aiCardTitle: { fontSize: 13, fontWeight: '700', marginBottom: 4 },
    aiCardBody:  { fontSize: 12, lineHeight: 18 },

    // ── Routine
    pillsScroll: { marginBottom: 12 },
    pillsRow: { gap: 8, paddingRight: 4 },
    categoryPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 11,
        paddingVertical: 7,
        borderRadius: 20,
        borderWidth: 1,
    },
    pillLabel: { fontSize: 12, fontWeight: '600' },
    pillBadge: {
        borderRadius: 10,
        paddingHorizontal: 6,
        paddingVertical: 1,
    },
    pillBadgeTxt: { fontSize: 10, fontWeight: '700' },
    routineCard: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
        marginBottom: 16,
    },
    routineRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 14,
    },
    routineIconBox: {
        width: 34,
        height: 34,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    routineTitle: { fontSize: 14, fontWeight: '600' },
    routineTime: { fontSize: 12, marginTop: 2 },
});
