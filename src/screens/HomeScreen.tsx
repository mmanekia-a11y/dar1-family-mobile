import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    Alert,
    ActivityIndicator,
    useWindowDimensions,
    Modal,
    Image,
    Animated,
    Vibration,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { HealthMetrics } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import { bandColor, bandFor, bandLabel, computeWellbeingFull } from '../care/wellbeing';
import type { DeviceMetrics, WellbeingBand } from '../care/wellbeing';
import DeviceInfo from 'react-native-device-info';
import NetInfo from '@react-native-community/netinfo';
import { getCategoryMeta, formatTime } from '../care/mockData';
import { getCircleMembers } from '../utils/circleApi';
import { useUnreadCounts } from '../utils/useUnreadCounts';
import type { CircleMember } from '../types';
import { getHealthMetrics, formatSleep } from '../care/healthData';
import { submitVitals, getMyVitalsHistory, getMemberVitalsLatest, getMemberVitalsHistory, type VitalsSnapshot } from '../utils/vitalsApi';
import { useRoutine } from '../care/RoutineContext';
import { useAuth } from '../contexts/AuthContext';
import Geolocation from '@react-native-community/geolocation';
import Config from 'react-native-config';
import { useLocation } from '../utils/useLocation';
import { getActiveSessionId } from '../utils/monitoringService';
import { apiRequest, api } from '../utils/apiClient';
import { triggerSOS } from '../utils/sosApi';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:          '#191B21',
    card:        '#191B21',
    border:      'rgba(255,255,255,0.07)',
    text:        '#FFFFFF',
    textSec:     '#6B7280',
    textDim:     '#374151',
    icon:        'rgba(255,255,255,0.78)',
    blue:        '#3B82F6',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    helpRed:     '#DC2626',
    purple:      '#A78BFA',
    teal:        '#2DD4BF',
    chartGrid:   'rgba(255,255,255,0.06)',
    nextEventBg: 'rgba(255,255,255,0.05)',
    askAI:       'rgb(20, 20, 20)',
    askAIText:   '#FFFFFF',
    fabAIBorder: 'rgba(255,255,255,0.08)',
    avatarCir: '#595959',
} as const;

const LIGHT = {
    bg:          '#f7f7f7',
    card:        '#f7f7f7',
    border:      'rgba(0,0,0,0.08)',
    text:        '#0F172A',
    textSec:     '#6B7280',
    textDim:     '#C4C8D0',
    icon:        'rgba(0,0,0,0.65)',
    blue:        '#3B82F6',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    helpRed:     '#DC2626',
    purple:      '#A78BFA',
    teal:        '#2DD4BF',
    chartGrid:   'rgba(0,0,0,0.05)',
    nextEventBg: '#ffffff',
    askAI:       '#0F172A',
    askAIText:   '#FFFFFF',
    avatarCir: '#c4c2c2',
    fabAIBorder: 'transparent',
} as const;

type Palette = Record<keyof typeof DARK, string>;

const AVATAR_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0891B2'];

// Ask Dar1 is hidden while we focus on injecting AI into Wallet, Messages, Calendar, and
// Location first — re-enable once those use cases are aggregated into a single assistant.
const SHOW_ASK_DAR1 = false;

// Hold duration (ms) required on the SOS FAB before it fires, so a stray tap can't trigger it.
const SOS_HOLD_MS = 1200;


type RootStackParamList = {
    Home: undefined;
    Location: undefined;
    Calendar: undefined;
    MyPeople: undefined;
    Resources: undefined;
    ActivityHistory: undefined;
    SafeWellbeing: undefined;
    Settings: undefined;
    RoutineSetup: undefined;
    GroupChat: undefined;
    MessagingInbox: undefined;
    Login: undefined;
    Dar1: undefined;
    Timeline: { category: import('../types').IncidentCategory; incidentId: string; incidentNumber: string; initialTimeline: import('../types').TimelineEntry[]; triggerSource?: 'immediate' | 'slider' };
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Home'>;
};

// ── Single vital column (hero card) ──────────────────────
function VitalItem({
    icon,
    color,
    value,
    label,
    fontSize,
    T,
}: {
    icon: string;
    color: string;
    value: string;
    label: string;
    fontSize?: number;
    T: Palette;
}) {
    return (
        <View style={[staticStyles.vitalItem, {
            //backgroundColor: color + '14', 
        borderRadius: 12 }]}>
            <Icon name={icon} size={15} color={color} />
            <Text style={[staticStyles.vitalValue, { fontSize: fontSize ?? 16, color: T.text }]}>{value}</Text>
            <Text style={[staticStyles.vitalLabel, { color: T.textSec }]}>{label}</Text>
        </View>
    );
}

// ── Pure-RN bar chart (no SVG) ───────────────────────────
const CHART_H   = 96;
const CHART_PAD = { h: 4, v: 18 };

function formatHourLabel(ts: number): string {
    const d = new Date(ts);
    const hr = d.getHours();
    if (hr === 0)  return '12a';
    if (hr === 12) return '12p';
    return hr < 12 ? `${hr}a` : `${hr - 12}p`;
}

function buildXLabels(period: '24h' | '7d' | '30d', n: number, timestamps?: number[]): (string | null)[] {
    if (timestamps && timestamps.length === n) {
        const step = Math.max(1, Math.floor(n / 5));
        return timestamps.map((ts, i) =>
            (i % step === 0 || i === n - 1) ? formatHourLabel(ts) : null,
        );
    }
    const now = new Date();
    if (period === '7d') {
        const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        return Array.from({ length: n }, (_, i) => {
            const d = new Date(now);
            d.setDate(d.getDate() - (n - 1 - i));
            return DAYS[d.getDay()];
        });
    }
    if (period === '24h') {
        const h = now.getHours();
        return Array.from({ length: n }, (_, i) => {
            if (i % 6 !== 0 && i !== n - 1) return null;
            const hr = (h - (n - 1 - i) + 24) % 24;
            if (hr === 0)  return '12a';
            if (hr === 12) return '12p';
            return hr < 12 ? `${hr}a` : `${hr - 12}p`;
        });
    }
    // '30d'
    return Array.from({ length: n }, (_, i) => {
        if (i % 5 !== 0 && i !== n - 1) return null;
        const d = new Date(now);
        d.setDate(d.getDate() - (n - 1 - i));
        return String(d.getDate());
    });
}

// Builds a 24-slot array for the trailing 24h window, index 0 = 23h ago … index 23 = current hour.
function buildRollingHourly(points: { ts: number; val: number }[]): (number | null)[] {
    const currentH = new Date().getHours();
    return Array.from({ length: 24 }, (_, i) => {
        const hr = (currentH - (23 - i) + 24) % 24;
        const bucket = points.filter(p => new Date(p.ts).getHours() === hr);
        if (bucket.length === 0) return null;
        return Math.round(bucket.reduce((sum, p) => sum + p.val, 0) / bucket.length);
    });
}

// Carries the last real score forward into gaps (hours with no reading) instead of leaving
// them empty — a score is a standing assessment that's still valid until the next one arrives,
// unlike a raw sensor reading. Leading gaps (before the first real value) stay null.
function forwardFill(values: (number | null)[]): (number | null)[] {
    let last: number | null = null;
    return values.map(v => {
        if (v != null) last = v;
        return last;
    });
}

// Restricts to the last 24h, rolls into hourly buckets, forward-fills gaps, then compacts
// back into real points with explicit timestamps (dropping only leading gaps with no data
// yet). The 24h filter matters: buildRollingHourly buckets purely by hour-of-day, so without
// it, a point from days ago sharing an hour-of-day with today would merge into today's bucket.
function hourlyScorePoints(points: { score: number; ts: number }[]): { score: number; ts: number }[] {
    const since  = Date.now() - 24 * 3_600_000;
    const recent = points.filter(p => p.ts >= since);
    if (recent.length === 0) return [];
    const hourly = forwardFill(buildRollingHourly(recent.map(p => ({ ts: p.ts, val: p.score }))));
    const nowTs = Date.now();
    return hourly
        .map((score, i) => score == null ? null : { score, ts: nowTs - (23 - i) * 3_600_000 })
        .filter((p): p is { score: number; ts: number } => p != null);
}

function ScoreBarChart({
    scores,
    timestamps,
    color,
    width,
    period,
    T,
    visibleCount,
}: {
    scores: number[];
    timestamps?: number[];
    color: string;
    width: number;
    period: '24h' | '7d' | '30d';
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

    const slotW   = width / (visibleCount ?? n);
    const totalW  = slotW * n;
    const barW    = Math.max(2, slotW * 0.6);
    const xLabels = buildXLabels(period, n, timestamps);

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
                    const barH  = Math.max(3, ((s - minS) / range) * innerH);
                    const x     = i * slotW + (slotW - barW) / 2;
                    const y     = CHART_PAD.v + innerH - barH;
                    const anim  = barProgress[i];

                    const animH = anim.interpolate({ inputRange: [0, 1], outputRange: [0, barH] });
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

            {/* X-axis labels */}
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

// ── Tesla-style nav row ───────────────────────────────────
function Row({
    icon,
    title,
    sub,
    right,
    onPress,
    T,
    styles,
}: {
    icon: string;
    title: string;
    sub?: string;
    right?: React.ReactNode;
    onPress?: () => void;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
}) {
    return (
        <TouchableOpacity style={styles.row} activeOpacity={0.65} onPress={onPress}>
            <Icon name={icon} size={26} color={T.icon} />
            <View style={staticStyles.rowMid}>
                <View style={staticStyles.rowTitleRow}>
                    <Text style={[staticStyles.rowTitle, { color: T.text }]}>{title}</Text>
                    {right != null && <View style={staticStyles.rowRight}>{right}</View>}
                    <Icon name="chevron-right" size={20} color={T.textDim} />
                </View>
                {sub ? <Text style={[staticStyles.rowSub, { color: T.textSec }]}>{sub}</Text> : null}
            </View>
        </TouchableOpacity>
    );
}

// ── Screen ────────────────────────────────────────────────
export default function HomeScreen({ navigation }: Props) {
    const insets  = useSafeAreaInsets();
    const { mode } = useTheme();
    const T        = mode === 'light' ? LIGHT : DARK;
    const styles  = useMemo(() => makeStyles(T), [T]);
    const { authState, activeMembership, allMemberships, switchCircle } = useAuth();

    const [circleMembers, setCircleMembers] = useState<CircleMember[]>([]);
    const [selectedMemberIdx, setSelectedMemberIdx] = useState(0);

    useEffect(() => {
        const orgId = activeMembership?.org_id;
        if (!orgId) return;
        getCircleMembers(orgId).then(members => {
            setCircleMembers(members);
            const myId = authState.responderProfile?.id;
            const myIdx = myId ? members.findIndex(m => m.user_id === myId) : -1;
            setSelectedMemberIdx(myIdx >= 0 ? myIdx : 0);
        }).catch((e) => { console.error('Failed to fetch circle members', e); });
    }, [activeMembership?.org_id]);

    const myId = authState.responderProfile?.id;
    const directPersonIds = useMemo(
        () => circleMembers.filter(m => m.user_id !== myId).map(m => m.user_id),
        [circleMembers, myId],
    );
    const { totalUnread, refresh: refreshUnread } = useUnreadCounts(directPersonIds);
    // Re-check unread counts whenever Home regains focus (e.g. coming back from a chat).
    useFocusEffect(useCallback(() => { refreshUnread(); }, [refreshUnread]));

    const [locationLabel, setLocationLabel] = useState<string | null>(null);

    const reverseGeocode = useCallback(async (lat: number, lng: number) => {
        try {
            const res = await fetch(
                `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${Config.GOOGLE_MAPS_API_KEY}`
            );
            const data = await res.json();
            if (data.status === 'OK' && data.results?.length) {
                setLocationLabel(data.results[0].formatted_address.split(',').slice(0, 3).join(',').trim());
            } else {
                console.warn('[Home] reverseGeocode non-OK status:', data.status, data.error_message);
            }
        } catch (e) {
            console.warn('[Home] reverseGeocode failed:', e);
        }
    }, []);

    // Authorization (incl. "Always" on iOS + background permission on Android)
    // is requested centrally by locationService's shared watcher — see useLocation below.
    useEffect(() => {
        Geolocation.getCurrentPosition(
            pos => reverseGeocode(pos.coords.latitude, pos.coords.longitude),
            () => {},
            { enableHighAccuracy: true, timeout: 10000 },
        );
    }, [reverseGeocode]);

    const coords = useLocation(c => { reverseGeocode(c.latitude, c.longitude); });

    // ── SOS false-alarm buffer ────────────────────────────
    const [sosBufferVisible, setSosBufferVisible] = useState(false);
    const [sosCountdown, setSosCountdown]         = useState(30);
    const [sosTriggering, setSosTriggering]       = useState(false);
    const sosCountdownRef  = useRef<ReturnType<typeof setInterval> | null>(null);
    const sosExecutingRef  = useRef(false);
    const sosProgressAnim  = useRef(new Animated.Value(1)).current;
    const sosPulseAnim     = useRef(new Animated.Value(1)).current;
    // Keep a stable ref to executeSOS so the interval callback is never stale
    const executeSOSRef    = useRef<() => void>(() => {});

    // ── SOS press-and-hold (FAB gate) ─────────────────────
    const sosHoldAnim         = useRef(new Animated.Value(0)).current;
    const sosHoldCompletedRef = useRef(false);

    // Circle (org) switcher only — the person switcher moved to the Safe & Wellbeing screen.
    const [circleDropdownOpen, setCircleDropdownOpen] = useState(false);
    const chartScrollRef = useRef<ScrollView>(null);
    const activeCircleMember = circleMembers[selectedMemberIdx] ?? null;
    const isViewingSelf = !activeCircleMember || activeCircleMember.user_id === authState.responderProfile?.id;

    const { nextTodayEvent, todayEvents, completedIds, toggleEvent } = useRoutine();
    const [showCompleteSheet, setShowCompleteSheet] = useState(false);
    const [health, setHealth] = useState<HealthMetrics | null>(null);
    const [device, setDevice] = useState<DeviceMetrics | null>(null);

    useFocusEffect(useCallback(() => {
        let active = true;
        getHealthMetrics().then(h => active && setHealth(h));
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
            setDevice({
                batteryLevel:   level,
                isCharging:     charging,
                connectionType: (net.type === 'wifi' || net.type === 'cellular') ? net.type : 'unknown',
                isConnected:    net.isConnected ?? false,
            });
        }).catch((e) => console.warn('[Home] Failed to read device/network status:', e));
        return () => { active = false; };
    }, []);

    const routineItems = useMemo(
        () => todayEvents.map(e => ({ ...e, completed: completedIds.has(e.id) })),
        [todayEvents, completedIds],
    );

    const wellbeing = useMemo(
        () => computeWellbeingFull(routineItems, health, device),
        [routineItems, health, device],
    );

    const { width: screenW } = useWindowDimensions();
    const chartWidth = screenW - 72;


    const [realScoreHistory, setRealScoreHistory] = useState<{ score: number; ts: number }[] | null>(null);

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
                .catch((e) => console.warn('[Home] Failed to fetch score history:', e));
        });
        return () => { active = false; };
    }, []);

    // Real self vitals history — hourly-bucketed + forward-filled, same treatment as the
    // Safe & Wellbeing screen's chart, used when there's no active-session score history
    // (the score-history endpoint above only returns data while a session is active).
    const [selfVitalsHistory, setSelfVitalsHistory] = useState<VitalsSnapshot[]>([]);

    useEffect(() => {
        let active = true;
        getMyVitalsHistory('7d').then(res => {
            if (!active) return;
            const snaps: VitalsSnapshot[] = (res as any)?.snapshots ?? [];
            if (snaps.length > 0) setSelfVitalsHistory(snaps);
        }).catch((e) => console.warn('[Home] getMyVitalsHistory failed:', e));
        return () => { active = false; };
    }, []);

    const selfVitalsScorePoints = useMemo(() => {
        const points = selfVitalsHistory
            .filter(s => s.wellbeing?.score != null)
            .map(s => ({ score: s.wellbeing.score as number, ts: new Date(s.recorded_at).getTime() }));
        return hourlyScorePoints(points);
    }, [selfVitalsHistory]);

    // Prefer real history (session-based, then vitals-history-based); with fewer than two
    // real points there's nothing to chart a trend from, so show just the single live score
    // rather than fabricating a plausible-looking 24h trend around it.
    const selfScorePoints = realScoreHistory
        ?? (selfVitalsScorePoints.length >= 2 ? selfVitalsScorePoints : [{ score: wellbeing.score, ts: Date.now() }]);

    // ── Member vitals + score history ────────────────────
    const [memberScoreHistory, setMemberScoreHistory] = useState<{ score: number; ts: number }[] | null>(null);
    const [memberVitals, setMemberVitals] = useState<VitalsSnapshot | null>(null);

    useEffect(() => {
        if (isViewingSelf) { setMemberScoreHistory(null); setMemberVitals(null); return; }
        const userId = activeCircleMember?.user_id;
        if (!userId) { setMemberScoreHistory([]); setMemberVitals(null); return; }
        let active = true;

        let accessDeniedAlerted = false;

        getMemberVitalsLatest(userId)
            .then(snap => { if (active) setMemberVitals(snap); })
            .catch((err: any) => {
                console.warn('[Home] getMemberVitalsLatest failed:', err);
                if (active && err?.status === 403 && !accessDeniedAlerted) {
                    accessDeniedAlerted = true;
                    Alert.alert(
                        'Access Denied',
                        `You don't have permission to view ${activeCircleMember?.name ?? 'this member'}'s health data.`,
                    );
                }
            });

        getMemberVitalsHistory(userId, '7d')
            .then(res => {
                if (!active) return;
                const snaps = (res as any)?.snapshots ?? [];
                const points = [...snaps]
                    .sort((a: any, b: any) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime())
                    .map((s: any) => ({
                        score: Math.max(20, Math.min(100, Math.round(s.wellbeing?.score ?? 0))),
                        ts: new Date(s.recorded_at).getTime(),
                    }))
                    .filter((p: any) => p.score > 0);
                setMemberScoreHistory(hourlyScorePoints(points));
            })
            .catch((err: any) => {
                console.warn('[Home] getMemberVitalsHistory failed:', err);
                if (active) setMemberScoreHistory([]);
                if (active && err?.status === 403 && !accessDeniedAlerted) {
                    accessDeniedAlerted = true;
                    Alert.alert(
                        'Access Denied',
                        `You don't have permission to view ${activeCircleMember?.name ?? 'this member'}'s health data.`,
                    );
                }
            });

        return () => { active = false; };
    }, [isViewingSelf, activeCircleMember?.user_id]);

    // ── Display values (self vs selected member) ──────────
    const memberRawScore: number | null = isViewingSelf
        ? null
        : (activeCircleMember?.active_session?.safety_score?.score
            ?? activeCircleMember?.last_heartbeat?.safe_score
            ?? null);
    const memberRawBand: WellbeingBand | null = isViewingSelf
        ? null
        : ((activeCircleMember?.active_session?.safety_score?.band as WellbeingBand) ?? null);

    const displayScore      = isViewingSelf ? wellbeing.score : (memberRawScore ?? 0);
    const displayBand       = isViewingSelf ? wellbeing.band  : (memberRawBand ?? bandFor(displayScore));
    const displayScoreColor = bandColor(displayBand);
    const displayBandLabel  = bandLabel(displayBand);
    const hasDisplayScore   = isViewingSelf || memberRawScore !== null;

    // With fewer than two real points there's nothing to chart a trend from — show just the
    // single current score (real if we have one, neutral 0 if genuinely nothing has synced
    // yet) rather than fabricating a plausible-looking 24h trend around it.
    const rawDisplayScorePoints = isViewingSelf
        ? selfScorePoints
        : (memberScoreHistory && memberScoreHistory.length >= 2
            ? memberScoreHistory
            : [{ score: displayScore, ts: Date.now() }]);
    // The rightmost bar ("now") is whatever the last synced snapshot happened to report, which
    // can lag the headline score above by up to the 30-minute sync cooldown — force it to match
    // so the big number and the chart never visibly disagree about the current score.
    const displayScorePoints = rawDisplayScorePoints.map((p, i) =>
        i === rawDisplayScorePoints.length - 1 ? { ...p, score: displayScore } : p);
    const displayScores     = displayScorePoints.map(p => p.score);
    const displayTimestamps = displayScorePoints.map(p => p.ts);

    // ── Push self vitals to backend ───────────────────────
    useEffect(() => {
        if (!health || !device) return;
        submitVitals({
            recorded_at:  health.lastSync,
            source:       health.source,
            vitals: {
                heart_rate_bpm:     health.heartRateBpm,
                spo2_pct:           health.spo2,
                steps:              health.steps,
                steps_goal:         health.stepsGoal,
                sleep_minutes:      health.sleepMinutes,
                sleep_deep_minutes: health.sleepDeepMinutes,
                sleep_rem_minutes:  health.sleepRemMinutes,
                sleep_bedtime:      health.sleepBedtime,
                sleep_wakeup:       health.sleepWakeup,
            },
            device: {
                ...(device.batteryLevel >= 0 && { battery_pct: Math.round(device.batteryLevel * 100) }),
                is_charging:     device.isCharging,
                connection_type: device.connectionType,
                is_connected:    device.isConnected,
            },
            wellbeing: {
                score:             wellbeing.score,
                band:              wellbeing.band,
                routine_completed: wellbeing.completed,
                routine_total:     wellbeing.total,
                breakdown: {
                    routine_pct:     wellbeing.breakdown?.routineAdherence ?? 0,
                    heart_rate_risk: wellbeing.breakdown?.heartRateRisk    ?? 0,
                    activity_risk:   wellbeing.breakdown?.activityRisk     ?? 0,
                    battery_risk:    wellbeing.breakdown?.batteryRisk      ?? 0,
                    network_risk:    wellbeing.breakdown?.networkRisk      ?? 0,
                    condition_base:  wellbeing.breakdown?.conditionBase    ?? 100,
                    acute_gate:      wellbeing.breakdown?.acuteGate        ?? 1,
                },
            },
        }).catch((e) => console.warn('[Home] Failed to submit wellbeing telemetry:', e));
    }, [health, device]);

    const [profilePhotoUri, setProfilePhotoUri] = useState('');

    useEffect(() => {
        api.get('/users/me').then((user: any) => {
            if (user?.profile_picture) setProfilePhotoUri(`data:image/jpeg;base64,${user.profile_picture}`);
        }).catch((e) => console.warn('[Home] Failed to fetch /users/me:', e));
    }, []);

    const [lastActivityLabel, setLastActivityLabel] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        getActiveSessionId().then(sessionId => {
            if (!sessionId) return;
            apiRequest<any>(`/monitoring/sessions/${sessionId}/telemetry?limit=1`)
                .then(res => {
                    if (!active) return;
                    const events: any[] = Array.isArray(res) ? res : ((res as any)?.data ?? []);
                    const last = events[0];
                    if (!last) return;
                    const ts = last.recorded_at ?? last.timestamp ?? last.created_at;
                    if (!ts) return;
                    const t = new Date(ts);
                    const timeStr = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
                    const typeLabel: Record<string, string> = {
                        location: 'Location update',
                        heart_rate: 'Heart rate reading',
                        battery: 'Battery update',
                        fall_detected: 'Fall detected',
                        audio_analysis: 'Audio analysis',
                        connectivity: 'Connectivity update',
                    };
                    const label = typeLabel[last.event_type] ?? last.event_type ?? 'Telemetry';
                    setLastActivityLabel(`${label} · ${timeStr}`);
                })
                .catch((e) => console.warn('[Home] Failed to fetch last activity telemetry:', e));
        });
        return () => { active = false; };
    }, []);

const completeNextEvent = useCallback(() => {
        if (!nextTodayEvent) return;
        setShowCompleteSheet(true);
    }, [nextTodayEvent]);

    const executeSOS = useCallback(async () => {
        if (sosExecutingRef.current) return;
        sosExecutingRef.current = true;
        if (sosCountdownRef.current) {
            clearInterval(sosCountdownRef.current);
            sosCountdownRef.current = null;
        }
        sosProgressAnim.stopAnimation();
        setSosTriggering(true);
        Vibration.vibrate([0, 80, 60, 80]);
        try {
            const sessionId = await getActiveSessionId();
            const location  = coords ? { lat: coords.latitude, lng: coords.longitude } : null;
            const result    = await triggerSOS(sessionId, location);
            setSosBufferVisible(false);
            setSosTriggering(false);
            sosExecutingRef.current = false;
            if (!result) {
                Alert.alert('Error', 'Could not send SOS. Please try again or call emergency services.');
                return;
            }
            navigation.navigate('Timeline', {
                category: null,
                incidentId: result.incident_id,
                incidentNumber: result.incident_number,
                initialTimeline: [],
                triggerSource: 'immediate',
            });
        } catch (e) {
            console.error('[Home] executeSOS failed:', e);
            setSosTriggering(false);
            sosExecutingRef.current = false;
            Alert.alert('Error', 'Could not send SOS. Please try again or call emergency services.');
        }
    }, [coords, navigation, sosProgressAnim]);

    // Keep ref current so the interval callback never captures a stale closure
    useEffect(() => { executeSOSRef.current = executeSOS; }, [executeSOS]);

    const cancelSOS = useCallback(() => {
        if (sosCountdownRef.current) {
            clearInterval(sosCountdownRef.current);
            sosCountdownRef.current = null;
        }
        sosProgressAnim.stopAnimation();
        sosPulseAnim.stopAnimation();
        setSosBufferVisible(false);
        setSosCountdown(30);
        sosExecutingRef.current = false;
    }, [sosProgressAnim, sosPulseAnim]);

    const onHelp = useCallback(() => {
        Vibration.vibrate(40);
        setSosCountdown(30);
        setSosBufferVisible(true);

        // Smooth progress bar draining over 30 s
        sosProgressAnim.setValue(1);
        Animated.timing(sosProgressAnim, {
            toValue: 0,
            duration: 30000,
            useNativeDriver: false,
        }).start();

        // Subtle pulse on the countdown number
        sosPulseAnim.setValue(1);
        Animated.loop(
            Animated.sequence([
                Animated.timing(sosPulseAnim, { toValue: 1.06, duration: 600, useNativeDriver: true }),
                Animated.timing(sosPulseAnim, { toValue: 1.00, duration: 600, useNativeDriver: true }),
            ]),
        ).start();

        // Tick every second; auto-fire at 0
        sosCountdownRef.current = setInterval(() => {
            setSosCountdown(prev => {
                if (prev <= 1) {
                    clearInterval(sosCountdownRef.current!);
                    sosCountdownRef.current = null;
                    executeSOSRef.current();
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
    }, [sosProgressAnim, sosPulseAnim]);

    // Requires a sustained hold on the SOS FAB (rather than a single tap) before opening the
    // false-alarm buffer, so a stray touch can't start the emergency flow.
    const onSOSPressIn = useCallback(() => {
        sosHoldCompletedRef.current = false;
        Vibration.vibrate(10);
        Animated.timing(sosHoldAnim, {
            toValue: 1,
            duration: SOS_HOLD_MS,
            useNativeDriver: false,
        }).start(({ finished }) => {
            if (!finished) return;
            sosHoldCompletedRef.current = true;
            sosHoldAnim.setValue(0);
            onHelp();
        });
    }, [sosHoldAnim, onHelp]);

    const onSOSPressOut = useCallback(() => {
        if (sosHoldCompletedRef.current) return;
        Animated.timing(sosHoldAnim, {
            toValue: 0,
            duration: 150,
            useNativeDriver: false,
        }).start();
    }, [sosHoldAnim]);

    if (!activeMembership) {
        return (
            <SafeAreaView style={[styles.root, { alignItems: 'center', justifyContent: 'center' }]} edges={['top']}>
                <StatusBar
                    barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                    backgroundColor={T.bg}
                />
                <ActivityIndicator size="large" color={T.blue} />
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView style={styles.root} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ─────────────────────────────────── */}
            <View style={staticStyles.header}>
                <View style={staticStyles.headerStack}>
                    <TouchableOpacity
                        style={staticStyles.headerGroupRow}
                        activeOpacity={0.65}
                        onPress={() => setCircleDropdownOpen(o => !o)}>
                        <Text style={[staticStyles.headerGroupLabel, { color: T.text }]} numberOfLines={1}>
                            {activeMembership?.org_name ?? '…'}
                        </Text>
                        <Icon
                            name={circleDropdownOpen ? 'keyboard-arrow-up' : 'keyboard-arrow-down'}
                            size={13}
                            color={T.textSec}
                        />
                    </TouchableOpacity>
                    {/* <Text style={[staticStyles.headerNameTxt, { color: T.text }]} numberOfLines={1}>
                        {activeCircleMember?.name ?? '…'}
                    </Text> */}
                </View>
                <TouchableOpacity
                    style={staticStyles.settingsBtn}
                    onPress={() => navigation.navigate('Settings')}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                    <View style={styles.avatarCircle}>
                        {profilePhotoUri
                            ? <Image source={{ uri: profilePhotoUri }} style={staticStyles.avatarImg} />
                            : <Text style={staticStyles.avatarTxt}>{authState.responderProfile?.name?.[0] ?? '?'}</Text>
                        }
                    </View>
                </TouchableOpacity>
            </View>

            {/* ── Dropdown (circle) ─────────────────────── */}
            <Modal
                transparent
                visible={circleDropdownOpen}
                animationType="fade"
                onRequestClose={() => setCircleDropdownOpen(false)}>
                <TouchableOpacity
                    style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                    activeOpacity={1}
                    onPress={() => setCircleDropdownOpen(false)}
                />
                <View style={[
                    staticStyles.dropdownPanel,
                    {
                        top: insets.top + 70,
                        backgroundColor: T.card,
                        borderColor: T.border,
                        shadowOpacity: mode === 'light' ? 0.12 : 0.5,
                    },
                ]}>
                    {allMemberships.map((m, i) => {
                        const isActive = m.org_id === activeMembership?.org_id;
                        return (
                            <TouchableOpacity
                                key={m.org_id}
                                style={[
                                    staticStyles.dropdownItem,
                                    isActive && { backgroundColor: T.blue + '18' },
                                    i < allMemberships.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border },
                                ]}
                                activeOpacity={0.7}
                                onPress={() => { switchCircle(m.org_id); setCircleDropdownOpen(false); }}>
                                <View style={[staticStyles.dropdownAvatar, { backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length] }]}>
                                    <Text style={staticStyles.dropdownAvatarTxt}>{m.org_name[0]}</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={[staticStyles.dropdownName, { color: T.text }]}>{m.org_name}</Text>
                                    <Text style={[staticStyles.dropdownAge, { color: T.textSec }]}>
                                        {m.group_type === 'care_group' ? 'Care Group' : m.org_type === 'business' ? 'Business' : 'Personal'}
                                    </Text>
                                </View>
                                {isActive && <Icon name="check" size={16} color={T.blue} />}
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </Modal>

            {/* ── Complete Event Sheet ──────────────────── */}
            <Modal
                transparent
                visible={showCompleteSheet}
                animationType="slide"
                onRequestClose={() => setShowCompleteSheet(false)}>
                <TouchableOpacity
                    style={staticStyles.sheetBackdrop}
                    activeOpacity={1}
                    onPress={() => setShowCompleteSheet(false)}
                />
                {nextTodayEvent && (() => {
                    const meta = getCategoryMeta(nextTodayEvent.category);
                    return (
                        <View style={[staticStyles.sheetPanel, { backgroundColor: T.card }]}>
                            <View style={staticStyles.sheetHandle} />

                            <View style={[staticStyles.sheetIconWrap, { backgroundColor: meta.soft }]}>
                                <Icon name={meta.icon} size={28} color={meta.color} />
                            </View>
                            <Text style={[staticStyles.sheetEyebrow, { color: T.textSec }]}>
                                {meta.label}  ·  {formatTime(nextTodayEvent.time)}
                            </Text>
                            <Text style={[staticStyles.sheetTitle, { color: T.text }]} numberOfLines={2}>
                                {nextTodayEvent.title}
                            </Text>
                            {nextTodayEvent.notes ? (
                                <Text style={[staticStyles.sheetNotes, { color: T.textSec }]} numberOfLines={2}>
                                    {nextTodayEvent.notes}
                                </Text>
                            ) : null}

                            <View style={[staticStyles.sheetDivider, { backgroundColor: T.border }]} />

                            <TouchableOpacity
                                activeOpacity={0.8}
                                style={[staticStyles.sheetConfirmBtn, { backgroundColor: T.green }]}
                                onPress={() => {
                                    toggleEvent(nextTodayEvent.id);
                                    setShowCompleteSheet(false);
                                }}>
                                <Icon name="check-circle" size={20} color="#fff" />
                                <Text style={staticStyles.sheetConfirmTxt}>Mark as complete</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                                activeOpacity={0.7}
                                style={staticStyles.sheetCalendarBtn}
                                onPress={() => {
                                    setShowCompleteSheet(false);
                                    navigation.navigate('Calendar');
                                }}>
                                <Icon name="calendar-today" size={16} color={T.textSec} />
                                <Text style={[staticStyles.sheetCalendarTxt, { color: T.textSec }]}>View in Calendar</Text>
                            </TouchableOpacity>

                            <View style={{ height: insets.bottom + 8 }} />
                        </View>
                    );
                })()}
            </Modal>

            <ScrollView
                contentContainerStyle={[staticStyles.scroll, { paddingBottom: insets.bottom + 120 }]}
                showsVerticalScrollIndicator={false}>

                {/* ── Safe & Wellbeing Hero Card ─────────── */}
                <View style={[styles.heroCard, {marginHorizontal: 10,  backgroundColor: T.nextEventBg}]} >

                    {/* Score header: label + band pill on one row, number below */}
                    <View style={{ marginBottom: 20 }}>
                        <View style={staticStyles.heroScoreTopRow}>
                            <Text style={[staticStyles.heroScoreLabel, { color: T.textSec }]}>Safe Score</Text>
                            <View style={[staticStyles.heroBandPill, { backgroundColor: displayScoreColor + '20' }]}>
                                <View style={[staticStyles.heroBandDot, { backgroundColor: displayScoreColor }]} />
                                <Text style={[staticStyles.heroBandTxt, { color: displayScoreColor }]}>
                                    {displayBandLabel}
                                </Text>
                            </View>
                        </View>
                        <TouchableOpacity onPress={() => isViewingSelf && navigation.navigate('SafeWellbeing')} style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
                            <Text style={[staticStyles.heroScoreNum, { color: displayScoreColor }]}>{hasDisplayScore ? displayScore : '—'}</Text>
                            <Icon name="chevron-right" size={22} color={T.textDim} style={{ marginBottom: 8 }} />
                        </TouchableOpacity>
                    </View>

                    {/* Trend chart – past 24 hours, scrollable */}
                    <View style={staticStyles.chartWrap}>
                        <Text style={[staticStyles.chartPeriodLabel, { color: T.textSec }]}>Past 24 hours</Text>
                        <ScrollView
                            ref={chartScrollRef}
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            onContentSizeChange={() =>
                                chartScrollRef.current?.scrollToEnd({ animated: false })
                            }>
                            <ScoreBarChart
                                scores={displayScores}
                                timestamps={displayTimestamps}
                                color={displayScoreColor}
                                width={chartWidth}
                                period="24h"
                                T={T}
                                visibleCount={8}
                            />
                        </ScrollView>
                    </View>

                    {/* Separator */}
                    <View style={styles.heroSep} />

                    {/* Row 3: 5 vitals spread evenly */}
                    {isViewingSelf ? (
                        health ? (
                            <View style={staticStyles.vitalsRow}>
                                <VitalItem icon="favorite"        color={T.red}    value={`${health.heartRateBpm}`}               label="bpm"   T={T} />
                                <VitalItem icon="air"             color={T.blue}   value={`${health.spo2}%`}                      label="O₂"    T={T} />
                                <VitalItem icon="bedtime"         color={T.purple} value={formatSleep(health.sleepMinutes)}       label="sleep" fontSize={12} T={T} />
                                <VitalItem icon="directions-walk" color={T.amber}  value={`${(health.steps / 1000).toFixed(1)}k`} label="steps" T={T} />
                                <VitalItem icon="thermostat"      color={T.teal}   value="98.4°"                                  label="temp"  T={T} />
                            </View>
                        ) : (
                            <View style={staticStyles.vitalsLoading}>
                                <ActivityIndicator color={displayScoreColor} size="small" />
                                <Text style={[staticStyles.vitalsLoadingTxt, { color: T.textSec }]}>Syncing health data…</Text>
                            </View>
                        )
                    ) : (() => {
                        const v = memberVitals?.vitals;
                        return (
                            <View style={staticStyles.vitalsRow}>
                                <VitalItem icon="favorite"        color={T.red}    value={v?.heart_rate_bpm != null ? `${v.heart_rate_bpm}` : '—'}               label="bpm"   T={T} />
                                <VitalItem icon="air"             color={T.blue}   value={v?.spo2_pct        != null ? `${v.spo2_pct}%`     : '—'}               label="O₂"    T={T} />
                                <VitalItem icon="bedtime"         color={T.purple} value={v?.sleep_minutes   != null ? formatSleep(v.sleep_minutes) : '—'}       label="sleep" fontSize={12} T={T} />
                                <VitalItem icon="directions-walk" color={T.amber}  value={v?.steps           != null ? `${(v.steps / 1000).toFixed(1)}k` : '—'} label="steps" T={T} />
                                <VitalItem icon="thermostat"      color={T.teal}   value="—"                                                                      label="temp"  T={T} />
                            </View>
                        );
                    })()}
                </View>

                    {/* ── Next Event + Quick Actions ── */}
                    <TouchableOpacity style={[styles.heroCard, {borderWidth: 0}]} activeOpacity={0.75} onPress={() => navigation.navigate('Calendar')}>
                        <View style={[staticStyles.nextEventRow, { backgroundColor: T.nextEventBg }]}>
                            <Icon name="event" size={20} color={T.icon} />
                            <View style={staticStyles.nextEventBody}>
                                <Text style={[staticStyles.nextEventEyebrow, { color: T.textSec }]}>Next Event</Text>
                                <Text style={[staticStyles.nextEventTitle, { color: T.text }]} numberOfLines={1}>
                                    {nextTodayEvent ? nextTodayEvent.title : 'No upcoming events'}
                                </Text>
                                {nextTodayEvent && (
                                    <Text style={[staticStyles.nextEventSub, { color: T.textSec }]}>
                                        {formatTime(nextTodayEvent.time)} · {getCategoryMeta(nextTodayEvent.category).label}
                                    </Text>
                                )}
                            </View>
                            {nextTodayEvent ? (
                                <TouchableOpacity
                                    onPress={completeNextEvent}
                                    activeOpacity={0.75}
                                    style={[staticStyles.completeBtn, { backgroundColor: T.green + '20' }]}>
                                    <Icon name="check" size={15} color={T.green} />
                                    <Text style={[staticStyles.completeBtnTxt, { color: T.green }]}>Done</Text>
                                </TouchableOpacity>
                            ) : (
                                <Icon name="chevron-right" size={18} color={T.textDim} />
                            )}
                        </View>
                        </TouchableOpacity>

                        <View style={[staticStyles.quickActionsRow, { paddingBottom: 20  }]}>
                            <TouchableOpacity
                                style={staticStyles.quickActionBtn}
                                activeOpacity={0.75}
                                onPress={() => navigation.navigate('MessagingInbox')}>
                                <View style={[staticStyles.quickActionIcon, { backgroundColor: T.text + '20' }]}>
                                    <Icon name="chat-bubble" size={22} color={T.text} />
                                    {totalUnread > 0 && (
                                        <View style={staticStyles.quickActionBadge}>
                                            <Text style={staticStyles.quickActionBadgeTxt}>
                                                {totalUnread > 9 ? '9+' : totalUnread}
                                            </Text>
                                        </View>
                                    )}
                                </View>
                                <Text style={[staticStyles.quickActionLabel, { color: T.textSec }]}>Messages</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={staticStyles.quickActionBtn}
                                activeOpacity={0.75}
                                onPress={() => navigation.navigate('Calendar')}>
                                <View style={[staticStyles.quickActionIcon, { backgroundColor: T.text + '20' }]}>
                                    <Icon name="calendar-today" size={22} color={T.text} />
                                </View>
                                <Text style={[staticStyles.quickActionLabel, { color: T.textSec }]}>Calendar</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={staticStyles.quickActionBtn}
                                activeOpacity={0.75}
                                onPress={() => navigation.navigate('Resources')}>
                                <View style={[staticStyles.quickActionIcon, { backgroundColor: T.text + '20' }]}>
                                    <Icon name="account-balance-wallet" size={22} color={T.text} />
                                </View>
                                <Text style={[staticStyles.quickActionLabel, { color: T.textSec }]}>Wallet</Text>
                            </TouchableOpacity>
                        </View>

                

                {/* ── Location ── */}
                <Row
                    icon="location-on"
                    title="Location"
                    sub={locationLabel ?? 'Acquiring location…'}
                    onPress={() => navigation.navigate('Location')}
                    T={T}
                    styles={styles}
                />

                {/* ── Safe & Wellbeing ── */}
                {/* <Row
                    icon="favorite"
                    title="Safe & Wellbeing"
                    sub={scoreBandLabel}
                    onPress={() => navigation.navigate('SafeWellbeing')}
                    right={
                        <Text style={[staticStyles.rowScoreNum, { color: scoreColor }]}>
                            {wellbeing.score}%
                        </Text>
                    }
                    T={T}
                    styles={styles}
                /> */}

                {/* ── My People ── */}
                {/* <Row
                    icon="group"
                    title="My People"
                    sub={`${circleMembers.length} caregivers & family`}
                    onPress={() => navigation.navigate('MyPeople')}
                    right={
                        <View style={staticStyles.clusterWrap}>
                            {circleMembers.slice(0, 4).map((m, i) => (
                                <View
                                    key={m.user_id}
                                    style={[
                                        staticStyles.clusterAvatar,
                                        {
                                            backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length],
                                            marginLeft: i === 0 ? 0 : -8,
                                            zIndex: circleMembers.length - i,
                                            borderColor: T.card,
                                        },
                                    ]}>
                                    <Text style={staticStyles.clusterTxt}>{m.name[0]}</Text>
                                </View>
                            ))}
                        </View>
                    }
                    T={T}
                    styles={styles}
                /> */}

                {/* ── Calendar ── */}
                {/* <Row
                    icon="event"
                    title="Calendar"
                    sub={`Today · ${upcomingTodayCount} upcoming event${upcomingTodayCount === 1 ? '' : 's'}`}
                    onPress={() => navigation.navigate('Calendar')}
                    T={T}
                    styles={styles}
                /> */}

                {/* ── Wallet ── */}
                {/* <Row
                    icon="account-balance-wallet"
                    title="Wallet"
                    sub="Medical docs, ID, insurance & more"
                    onPress={() => navigation.navigate('Resources')}
                    T={T}
                    styles={styles}
                /> */}

                {/* ── Evidence of Activity ── */}
                {/* <Row
                    icon="timeline"
                    title="Activity History"
                    sub={lastActivityLabel ?? 'Fetching activity…'}
                    onPress={() => navigation.navigate('ActivityHistory')}
                    T={T}
                    styles={styles}
                /> */}

            </ScrollView>

            {/* ── SOS False-Alarm Buffer Sheet ─────────── */}
            <Modal
                visible={sosBufferVisible}
                transparent
                animationType="slide"
                statusBarTranslucent
                onRequestClose={cancelSOS}>
                {/* Non-tappable backdrop — user must make a choice */}
                <View style={staticStyles.sheetBackdrop} />

                <View style={[staticStyles.sheetPanel, { backgroundColor: T.card }]}>
                    <View style={staticStyles.sheetHandle} />

                    {/* Icon */}
                    <View style={[staticStyles.sheetIconWrap, { backgroundColor: T.red + '18' }]}>
                        <Icon name="warning" size={28} color={T.red} />
                    </View>

                    <Text style={[staticStyles.sheetEyebrow, { color: T.textSec }]}>Emergency Check</Text>

                    {/* Dar1 message bubble */}
                    <View style={[staticStyles.sosBubble, { backgroundColor: T.nextEventBg, borderColor: T.border }]}>
                        <Text style={[staticStyles.sosBubbleName, { color: T.red }]}>Dar1</Text>
                        <Text style={[staticStyles.sosBubbleMsg, { color: T.text }]}>
                            Are you okay? If this is a real emergency, stay still — your family will be alerted automatically. Tap below if you're safe.
                        </Text>
                    </View>

                    {/* Countdown ring */}
                    <Animated.View style={[
                        staticStyles.sosCountdownWrap,
                        { borderColor: T.red + '55', transform: [{ scale: sosPulseAnim }] },
                    ]}>
                        <Text style={[staticStyles.sosCountdownNum, { color: T.red }]}>{sosCountdown}</Text>
                        <Text style={[staticStyles.sosCountdownSub, { color: T.textSec }]}>seconds</Text>
                    </Animated.View>

                    {/* Draining progress bar */}
                    <View style={[staticStyles.sosProgressTrack, { backgroundColor: T.border }]}>
                        <Animated.View style={[
                            staticStyles.sosProgressFill,
                            {
                                backgroundColor: T.red,
                                width: sosProgressAnim.interpolate({
                                    inputRange: [0, 1],
                                    outputRange: ['0%', '100%'],
                                }),
                            },
                        ]} />
                    </View>

                    <View style={[staticStyles.sheetDivider, { backgroundColor: T.border }]} />

                    {/* False alarm — primary green CTA */}
                    <TouchableOpacity
                        activeOpacity={0.8}
                        style={[staticStyles.sheetConfirmBtn, { backgroundColor: T.green }]}
                        onPress={cancelSOS}
                        disabled={sosTriggering}>
                        <Icon name="check-circle" size={20} color="#fff" />
                        <Text style={staticStyles.sheetConfirmTxt}>I'm OK — False Alarm</Text>
                    </TouchableOpacity>

                    {/* Alert now — secondary text-link style */}
                    <TouchableOpacity
                        activeOpacity={0.7}
                        style={[staticStyles.sheetCalendarBtn, sosTriggering && { opacity: 0.5 }]}
                        onPress={executeSOS}
                        disabled={sosTriggering}>
                        {sosTriggering
                            ? <ActivityIndicator color={T.red} size="small" />
                            : <Icon name="call" size={16} color={T.red} />}
                        <Text style={[staticStyles.sheetCalendarTxt, { color: T.red }]}>
                            {sosTriggering ? 'Alerting…' : 'Alert My Family Now'}
                        </Text>
                    </TouchableOpacity>

                    <View style={{ height: insets.bottom + 8 }} />
                </View>
            </Modal>

            {/* ── FABs ──────────────────────────────────── */}
            <View style={[staticStyles.fabRow, { bottom: insets.bottom + 24 }]}>
                {SHOW_ASK_DAR1 && (
                    <TouchableOpacity
                        style={[staticStyles.fab, styles.fabAI]}
                        activeOpacity={0.85}
                        onPress={() => navigation.navigate('Dar1')}>
                        <Icon name="mic" size={20} color={T.askAIText} />
                        <Text style={[staticStyles.fabTxt, { color: T.askAIText }]}>Ask Dar1</Text>
                    </TouchableOpacity>
                )}
                <TouchableOpacity
                    style={[staticStyles.fab, staticStyles.fabHelp, staticStyles.sosFabWrap, {maxWidth: 200}]}
                    activeOpacity={0.85}
                    delayPressOut={0}
                    onPressIn={onSOSPressIn}
                    onPressOut={onSOSPressOut}>
                    <Animated.View
                        pointerEvents="none"
                        style={[
                            staticStyles.sosHoldFill,
                            {
                                width: sosHoldAnim.interpolate({
                                    inputRange: [0, 1],
                                    outputRange: ['0%', '100%'],
                                }),
                            },
                        ]}
                    />
                    <Icon name="call" size={20} color="#FFF" />
                    <Text style={[staticStyles.fabTxt, { color: '#FFF' }]}>SOS</Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

// ── Theme-dependent styles factory ───────────────────────
function makeStyles(T: Palette) {
    return StyleSheet.create({
        root:    { flex: 1, backgroundColor: T.bg },
        heroCard: {
            backgroundColor: T.card,
            borderRadius: 18,
            borderColor: T.border,
            borderWidth: 1,
            paddingHorizontal: 20,
            paddingTop: 18,
            paddingBottom: 18,
            marginBottom: 12,
        },
        heroSep: {
            height: StyleSheet.hairlineWidth,
            backgroundColor: T.border,
            marginHorizontal: -20,
            marginBottom: 18,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: T.card,
            borderRadius: 16,
            borderColor: T.border,
            paddingHorizontal: 20,
            paddingVertical: 18,
            marginBottom: 10,
            gap: 16,
        },
        fabAI: {
            backgroundColor: T.askAI,
            borderWidth: 1,
            borderColor: T.fabAIBorder,
        },
        avatarCircle: {
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: T.avatarCir,
            alignItems: 'center',
            justifyContent: 'center',
        },
    });
}

// ── Static (layout-only) styles ───────────────────────────
const staticStyles = StyleSheet.create({
    scroll: { paddingHorizontal: 4, paddingTop: 6 },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 20,
        paddingTop: 10,
        paddingBottom: 14,
    },
    headerMid: { flex: 1, minWidth: 0 },
    headerSub:  { fontSize: 12, marginTop: 4 },

    namePill: { flex: 1, flexShrink: 1, minWidth: 0 },
    namePillRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    namePillTxt: { fontSize: 20, fontWeight: '700', flexShrink: 1 },
    headerGroupTxt: { fontSize: 12, fontWeight: '500', marginBottom: 2 },
    headerIconBtn: { marginLeft: 12, marginRight: 12 },
    settingsBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        overflow: 'hidden',
        marginLeft: 8,
    },
 
    avatarTxt: { color: '#FFF', fontSize: 17, fontWeight: '700' },
    avatarImg: { width: 40, height: 40, borderRadius: 20 },

    heroTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginBottom: 18,
    },
    heroCardTitle: {
        flex: 1,
        fontSize: 17,
        fontWeight: '600',
    },
    heroScoreRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        marginBottom: 20,
    },
    heroScoreTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 6,
    },
    heroScoreRight: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 4,
        marginRight: 8,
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
        alignSelf: 'flex-end',
        marginBottom: 6,
    },
    heroBandDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
    },
    heroBandTxt: {
        fontSize: 13,
        fontWeight: '600',
    },
    heroScoreLabel: {
        fontSize: 14,
        fontWeight: '600',
        marginBottom: 4,
    },

    vitalsRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
    },
    vitalItem: {
        flex: 1,
        alignItems: 'center',
        gap: 3,
        paddingVertical: 10,
        paddingHorizontal: 4,
        marginHorizontal: 2,
    },
    vitalValue: {
        fontSize: 16,
        fontWeight: '700',
    },
    vitalLabel: {
        fontSize: 10,
        fontWeight: '500',
    },

    chartWrap: {
        marginBottom: 16,
    },
    chartLabelRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        marginBottom: 4,
    },
    chartLabel: {
        fontSize: 11,
        fontWeight: '500',
    },

    nextEventRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        borderRadius: 12,
        padding: 12,
    },
    nextEventBody: { flex: 1 },
    nextEventEyebrow: {
        fontSize: 11,
        fontWeight: '500',
        marginBottom: 3,
    },
    nextEventTitle: {
        fontSize: 15,
        fontWeight: '600',
    },
    nextEventSub: {
        fontSize: 12,
        marginTop: 3,
    },

    rowScoreNum: {
        fontSize: 15,
        fontWeight: '700',
    },

    vitalsLoading: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 8,
    },
    vitalsLoadingTxt: {
        fontSize: 13,
    },

    rowMid: { flex: 1 },
    rowTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    rowTitle: { flex: 1, fontSize: 17, fontWeight: '600' },
    rowSub:   { fontSize: 13, marginTop: 4 },
    rowRight: { marginRight: 8 },

    clusterWrap: { flexDirection: 'row', alignItems: 'center' },
    clusterAvatar: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
    },
    clusterTxt: { color: '#FFF', fontSize: 10, fontWeight: '700' },

    fabRow: {
        position: 'absolute',
        left: 16,
        right: 16,
        flexDirection: 'row',
        justifyContent: 'center',
        gap: 10,
    },
    fab: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        borderRadius: 100,
        paddingVertical: 16,
    },
    fabHelp: { backgroundColor: '#DC2626' },
    sosFabWrap: { overflow: 'hidden', position: 'relative' },
    sosHoldFill: {
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        backgroundColor: 'rgba(255,255,255,0.35)',
    },
    fabChat: { backgroundColor: '#3B5BFF' },
    fabTxt:  { fontSize: 15, fontWeight: '700' },
    chatBtn: { marginHorizontal: 20 },
    completeBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    completeBtnTxt: { fontSize: 13, fontWeight: '700' },

    dropdownPanel: {
        position: 'absolute',
        left: 20,
        width: 230,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowRadius: 12,
        elevation: 12,
        overflow: 'hidden',
    },
    dropdownItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
    },
    dropdownAvatar: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dropdownAvatarTxt: { color: '#FFF', fontSize: 14, fontWeight: '700' },
    dropdownAvatarImg: { width: 34, height: 34, borderRadius: 17 },
    dropdownName: { fontSize: 15, fontWeight: '600' },
    dropdownAge: { fontSize: 12, marginTop: 1 },

    quickActionsRow: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        paddingTop: 2,
    },
    quickActionBtn: {
        alignItems: 'center',
        gap: 8,
        flex: 1,
    },
    quickActionIcon: {
        width: 52,
        height: 52,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
    },
    quickActionBadge: {
        position: 'absolute',
        top: -4,
        right: -4,
        minWidth: 20,
        height: 20,
        borderRadius: 10,
        paddingHorizontal: 5,
        backgroundColor: '#EF4444',
        alignItems: 'center',
        justifyContent: 'center',
    },
    quickActionBadgeTxt: { color: '#FFF', fontSize: 11, fontWeight: '700' },
    quickActionLabel: {
        fontSize: 12,
        fontWeight: '600',
    },

    headerPicker: {
        flex: 1,
        minWidth: 0,
    },
    headerPickerTxt: {
        fontSize: 16,
        fontWeight: '700',
        flexShrink: 1,
    },
    headerDivider: {
        width: StyleSheet.hairlineWidth,
        height: 32,
        marginHorizontal: 10,
    },
    statsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginTop: 8,
    },
    statCell: {
        flex: 1,
        alignItems: 'center',
        gap: 2,
    },
    statCellVal: {
        fontSize: 13,
        fontWeight: '700',
    },
    statCellLbl: {
        fontSize: 9,
        fontWeight: '600',
        letterSpacing: 0.5,
    },
    statDivider: {
        width: StyleSheet.hairlineWidth,
        height: 20,
    },
    chartPeriodLabel: {
        fontSize: 11,
        fontWeight: '600',
        marginBottom: 6,
    },
    headerStack: {
        flex: 1,
        minWidth: 0,
        justifyContent: 'center',
    },
    headerGroupRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        marginBottom: 1,
    },
    headerGroupLabel: {
        fontSize: 20,
        fontWeight: '700',
        flexShrink: 1,
    },
    headerNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        minWidth: 0,
    },
    headerNameTxt: {
        fontSize: 24,
        fontWeight: '700',
        flexShrink: 1,
    },

    headerChips: {
        flex: 1,
        flexDirection: 'row',
        gap: 8,
        alignItems: 'center',
        minWidth: 0,
    },
    headerChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 20,
        paddingHorizontal: 10,
        paddingVertical: 6,
        flexShrink: 1,
        minWidth: 0,
    },
    headerChipTxt: {
        fontSize: 13,
        fontWeight: '600',
        flexShrink: 1,
    },

    sheetBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    sheetPanel: {
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingHorizontal: 24,
        paddingTop: 12,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.12,
        shadowRadius: 16,
        elevation: 16,
    },
    sheetHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        backgroundColor: '#00000022',
        marginBottom: 20,
    },
    sheetIconWrap: {
        width: 64,
        height: 64,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 14,
    },
    sheetEyebrow: {
        fontSize: 12,
        fontWeight: '600',
        letterSpacing: 0.5,
        textTransform: 'uppercase',
        marginBottom: 6,
    },
    sheetTitle: {
        fontSize: 22,
        fontWeight: '700',
        textAlign: 'center',
        marginBottom: 6,
    },
    sheetNotes: {
        fontSize: 14,
        textAlign: 'center',
        marginBottom: 4,
    },
    sheetDivider: {
        height: StyleSheet.hairlineWidth,
        alignSelf: 'stretch',
        marginVertical: 20,
    },
    sheetConfirmBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        alignSelf: 'stretch',
        paddingVertical: 16,
        borderRadius: 16,
        marginBottom: 12,
    },
    sheetConfirmTxt: {
        color: '#fff',
        fontSize: 16,
        fontWeight: '700',
    },
    sheetCalendarBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 10,
    },
    sheetCalendarTxt: {
        fontSize: 14,
        fontWeight: '600',
    },

    // ── SOS false-alarm buffer ────────────────────────────
    sosBubble: {
        alignSelf: 'stretch',
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 14,
        marginBottom: 20,
    },
    sosBubbleName: {
        fontSize: 11,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 0.8,
        marginBottom: 6,
    },
    sosBubbleMsg: {
        fontSize: 15,
        lineHeight: 22,
    },
    sosCountdownWrap: {
        alignItems: 'center',
        justifyContent: 'center',
        width: 88,
        height: 88,
        borderRadius: 44,
        borderWidth: 2.5,
        alignSelf: 'center',
        marginBottom: 18,
    },
    sosCountdownNum: {
        fontSize: 34,
        fontWeight: '800',
        lineHeight: 38,
    },
    sosCountdownSub: {
        fontSize: 10,
        fontWeight: '600',
        letterSpacing: 0.5,
    },
    sosProgressTrack: {
        alignSelf: 'stretch',
        height: 3,
        borderRadius: 2,
        marginBottom: 20,
        overflow: 'hidden',
    },
    sosProgressFill: {
        height: 3,
        borderRadius: 2,
    },
});
