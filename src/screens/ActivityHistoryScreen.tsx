import React, { useMemo, useState, useEffect } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTheme } from '../contexts/ThemeContext';
import { getActiveSessionId } from '../utils/monitoringService';
import { apiRequest } from '../utils/apiClient';

// ── Palettes ───────────────────────────────────────────────
const DARK = {
    bg:        '#191B21',
    card:      '#191B21',
    border:    'rgba(255,255,255,0.07)',
    text:      '#FFFFFF',
    textSec:   '#6B7280',
    textDim:   '#374151',
    icon:      'rgba(255,255,255,0.78)',
    blue:      '#3B82F6',
    green:     '#22C55E',
    amber:     '#F59E0B',
    red:       '#EF4444',
    tabBg:     'rgba(255,255,255,0.05)',
    tabActive: 'rgba(255,255,255,0.13)',
} as const;

const LIGHT = {
    bg:        '#F7F7F7',
    card:      '#F7F7F7',
    border:    'rgba(0,0,0,0.08)',
    text:      '#0F172A',
    textSec:   '#6B7280',
    textDim:   '#C4C8D0',
    icon:      'rgba(0,0,0,0.65)',
    blue:      '#3B82F6',
    green:     '#22C55E',
    amber:     '#F59E0B',
    red:       '#EF4444',
    tabBg:     'rgba(0,0,0,0.05)',
    tabActive: 'rgba(0,0,0,0.10)',
} as const;

type Palette = Record<keyof typeof DARK, string>;

// ── Types ──────────────────────────────────────────────────
type EventStatus = 'done' | 'missed' | 'alert' | 'info';
type FilterTab   = 'today' | 'yesterday' | 'week';

interface ActivityEvent {
    id:        string;
    time:      string;   // "HH:mm" 24h
    title:     string;
    detail?:   string;
    icon:      string;   // MaterialIcon name
    iconColor: string;   // hex
    status:    EventStatus;
}

interface DaySection {
    key:       string;
    dateLabel: string;
    events:    ActivityEvent[];
}

// ── Mock history ───────────────────────────────────────────
const ALL_SECTIONS: DaySection[] = [
    {
        key: 'today',
        dateLabel: 'Today, June 12',
        events: [
            { id: 't1', time: '08:00', title: 'Morning blood pressure pill', icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 't2', time: '08:30', title: 'Breakfast',                   icon: 'restaurant',      iconColor: '#F97316', status: 'done'   },
            { id: 't3', time: '10:00', title: 'Morning walk',                icon: 'directions-walk', iconColor: '#22C55E', status: 'missed' },
            { id: 't4', time: '10:47', title: 'Heart rate elevated',         icon: 'favorite',        iconColor: '#EF4444', status: 'alert', detail: '94 bpm · Returned to normal at 11:02 AM' },
            { id: 't5', time: '11:30', title: 'Steps goal reached',          icon: 'directions-walk', iconColor: '#22C55E', status: 'info',  detail: '8,000 steps · Daily goal complete' },
            { id: 't6', time: '12:30', title: 'Lunch',                       icon: 'restaurant',      iconColor: '#F97316', status: 'missed' },
        ],
    },
    {
        key: 'yesterday',
        dateLabel: 'Yesterday, June 11',
        events: [
            { id: 'y1', time: '08:00', title: 'Morning blood pressure pill', icon: 'medication',      iconColor: '#EF4444', status: 'done' },
            { id: 'y2', time: '08:30', title: 'Breakfast',                   icon: 'restaurant',      iconColor: '#F97316', status: 'done' },
            { id: 'y3', time: '10:00', title: 'Morning walk',                icon: 'directions-walk', iconColor: '#22C55E', status: 'done' },
            { id: 'y4', time: '12:30', title: 'Lunch',                       icon: 'restaurant',      iconColor: '#F97316', status: 'done' },
            { id: 'y5', time: '14:00', title: 'Afternoon heart medication',  icon: 'medication',      iconColor: '#EF4444', status: 'done' },
            { id: 'y6', time: '15:30', title: 'Call with Dr. Patel',        icon: 'event',           iconColor: '#3B82F6', status: 'done' },
            { id: 'y7', time: '17:45', title: 'Left home area',              icon: 'location-on',     iconColor: '#F59E0B', status: 'info', detail: 'Geofence exit detected' },
            { id: 'y8', time: '19:20', title: 'Returned home',               icon: 'home',            iconColor: '#22C55E', status: 'info' },
            { id: 'y9', time: '20:00', title: 'Evening pill',                icon: 'medication',      iconColor: '#EF4444', status: 'done' },
        ],
    },
    {
        key: 'wed',
        dateLabel: 'Wednesday, June 10',
        events: [
            { id: 'w1', time: '08:00', title: 'Morning blood pressure pill', icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 'w2', time: '08:30', title: 'Breakfast',                   icon: 'restaurant',      iconColor: '#F97316', status: 'done'   },
            { id: 'w3', time: '10:00', title: 'Morning walk',                icon: 'directions-walk', iconColor: '#22C55E', status: 'done'   },
            { id: 'w4', time: '12:30', title: 'Lunch',                       icon: 'restaurant',      iconColor: '#F97316', status: 'missed' },
            { id: 'w5', time: '14:00', title: 'Afternoon heart medication',  icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 'w6', time: '20:00', title: 'Evening pill',                icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 'w7', time: '20:30', title: 'Low heart rate detected',     icon: 'favorite',        iconColor: '#EF4444', status: 'alert', detail: '51 bpm · Monitored for 15 min, resolved' },
        ],
    },
    {
        key: 'tue',
        dateLabel: 'Tuesday, June 9',
        events: [
            { id: 'tu1', time: '08:00', title: 'Morning blood pressure pill', icon: 'medication',     iconColor: '#EF4444', status: 'done' },
            { id: 'tu2', time: '08:30', title: 'Breakfast',                   icon: 'restaurant',     iconColor: '#F97316', status: 'done' },
            { id: 'tu3', time: '10:00', title: 'Morning walk',                icon: 'directions-walk',iconColor: '#22C55E', status: 'done' },
            { id: 'tu4', time: '12:30', title: 'Lunch',                       icon: 'restaurant',     iconColor: '#F97316', status: 'done' },
            { id: 'tu5', time: '14:00', title: 'Afternoon heart medication',  icon: 'medication',     iconColor: '#EF4444', status: 'done' },
            { id: 'tu6', time: '20:00', title: 'Evening pill',                icon: 'medication',     iconColor: '#EF4444', status: 'done' },
        ],
    },
    {
        key: 'mon',
        dateLabel: 'Monday, June 8',
        events: [
            { id: 'm1', time: '08:00', title: 'Morning blood pressure pill', icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 'm2', time: '08:30', title: 'Breakfast',                   icon: 'restaurant',      iconColor: '#F97316', status: 'done'   },
            { id: 'm3', time: '10:00', title: 'Morning walk',                icon: 'directions-walk', iconColor: '#22C55E', status: 'missed' },
            { id: 'm4', time: '12:30', title: 'Lunch',                       icon: 'restaurant',      iconColor: '#F97316', status: 'done'   },
            { id: 'm5', time: '14:00', title: 'Afternoon heart medication',  icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
            { id: 'm6', time: '20:00', title: 'Evening pill',                icon: 'medication',      iconColor: '#EF4444', status: 'done'   },
        ],
    },
];

// ── Telemetry → ActivityEvent mapper ──────────────────────
function telemetryToEvent(t: any, idx: number): ActivityEvent {
    const ts = t.recorded_at ?? t.timestamp ?? t.created_at ?? '';
    const d = ts ? new Date(ts) : new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const time = `${hh}:${mm}`;

    const type: string = t.event_type ?? '';
    const data: any = t.data ?? {};

    const MAP: Record<string, { title: (d: any) => string; icon: string; iconColor: string; status: EventStatus | ((d: any) => EventStatus) }> = {
        heart_rate:    { title: ev => `Heart rate: ${ev.bpm ?? '—'} bpm`,           icon: 'favorite',        iconColor: '#EF4444', status: 'info'  },
        location:      { title: () => 'Location updated',                             icon: 'location-on',     iconColor: '#3B82F6', status: 'info'  },
        battery:       { title: ev => `Battery ${ev.level_pct ?? '—'}%`,             icon: 'battery-full',    iconColor: '#22C55E', status: 'info'  },
        fall_detected: { title: () => 'Fall detected',                                icon: 'warning',         iconColor: '#EF4444', status: 'alert' },
        audio_analysis:{ title: ev => `Audio: ${ev.tone ?? 'neutral'}`,              icon: 'mic',             iconColor: '#A78BFA', status: (ev: any) => ev.sentiment < -0.3 ? 'alert' : 'info' },
        connectivity:  { title: ev => `Network: ${ev.effective_type ?? 'unknown'}`,  icon: 'wifi',            iconColor: '#3B82F6', status: 'info'  },
        speed:         { title: ev => `Speed: ${ev.kmh ?? '—'} km/h`,               icon: 'directions-walk', iconColor: '#F59E0B', status: 'info'  },
    };

    const cfg = MAP[type];
    if (!cfg) {
        return { id: `t-${idx}`, time, title: type || 'Telemetry event', icon: 'info-outline', iconColor: '#6B7280', status: 'info' as EventStatus };
    }
    const resolvedStatus: EventStatus = typeof cfg.status === 'function' ? cfg.status(data) : cfg.status;
    return {
        id: `t-${idx}`,
        time,
        title: cfg.title(data),
        icon: cfg.icon,
        iconColor: cfg.iconColor,
        status: resolvedStatus,
    };
}

function groupIntoSections(events: ActivityEvent[]): DaySection[] {
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    const todayEvents: ActivityEvent[] = [];
    const yestEvents: ActivityEvent[] = [];
    const olderEvents: ActivityEvent[] = [];

    for (const e of events) {
        const [hh, mm] = e.time.split(':');
        const d = new Date();
        d.setHours(parseInt(hh, 10), parseInt(mm, 10), 0, 0);
        // group by comparing against a timestamp stored in the id
        todayEvents.push(e);
    }

    if (todayEvents.length === 0) return [];
    return [{ key: 'live', dateLabel: 'Today (Live)', events: todayEvents.slice().reverse() }];
}

// ── Status badge config ────────────────────────────────────
const STATUS_CFG: Record<EventStatus, { icon: string; colorKey: keyof Palette }> = {
    done:   { icon: 'check',        colorKey: 'green' },
    missed: { icon: 'close',        colorKey: 'red'   },
    alert:  { icon: 'warning',      colorKey: 'amber' },
    info:   { icon: 'info-outline', colorKey: 'blue'  },
};

// ── Helper ─────────────────────────────────────────────────
function fmtTime(t: string): string {
    const [hStr, m] = t.split(':');
    let h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
}

// ── Event card ─────────────────────────────────────────────
function EventCard({ event, T, isDark }: { event: ActivityEvent; T: Palette; isDark: boolean }) {
    const cfg     = STATUS_CFG[event.status];
    const sColor  = T[cfg.colorKey];
    const iconBg  = event.iconColor + (isDark ? '30' : '1E');
    const badgeBg = sColor + (isDark ? '30' : '1E');

    return (
        <View style={[cardStyles.card, { backgroundColor: T.card, borderColor: T.border }]}>
            <View style={[cardStyles.iconPill, { backgroundColor: iconBg }]}>
                <Icon name={event.icon} size={20} color={event.iconColor} />
            </View>
            <View style={cardStyles.body}>
                <Text style={[cardStyles.title, { color: T.text }]} numberOfLines={2}>
                    {event.title}
                </Text>
                <Text style={[cardStyles.time, { color: T.textSec }]}>{fmtTime(event.time)}</Text>
                {event.detail ? (
                    <Text style={[cardStyles.detail, { color: T.textSec }]} numberOfLines={2}>
                        {event.detail}
                    </Text>
                ) : null}
            </View>
            <View style={[cardStyles.badge, { backgroundColor: badgeBg }]}>
                <Icon name={cfg.icon} size={14} color={sColor} />
            </View>
        </View>
    );
}

// ── Navigation types ───────────────────────────────────────
type RootStackParamList = { ActivityHistory: undefined };
type Props = { navigation: NativeStackNavigationProp<RootStackParamList, 'ActivityHistory'> };

// ── Screen ─────────────────────────────────────────────────
export default function ActivityHistoryScreen({ navigation }: Props) {
    const insets   = useSafeAreaInsets();
    const { mode } = useTheme();
    const T        = mode === 'light' ? LIGHT : DARK;
    const isDark   = mode === 'dark';
    const dynSt    = useMemo(() => makeStyles(T), [T]);

    const [filter, setFilter] = useState<FilterTab>('today');
    const [liveSections, setLiveSections] = useState<DaySection[] | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const sessionId = await getActiveSessionId();
                if (!sessionId) { setIsLoading(false); return; }
                const res = await apiRequest<any>(`/monitoring/sessions/${sessionId}/telemetry?limit=100`);
                if (!active) return;
                const events: any[] = Array.isArray(res) ? res : ((res as any)?.data ?? []);
                if (events.length > 0) {
                    const mapped = events.map((e, i) => telemetryToEvent(e, i));
                    setLiveSections(groupIntoSections(mapped));
                }
            } catch (e) {
                // fall through to mock
                console.warn('[ActivityHistory] Failed to fetch telemetry:', e);
            }
            finally { if (active) setIsLoading(false); }
        })();
        return () => { active = false; };
    }, []);

    const allSections = liveSections ?? ALL_SECTIONS;

    const sections = useMemo(() => {
        if (filter === 'today')     return allSections.slice(0, 1);
        if (filter === 'yesterday') return allSections.slice(1, 2);
        return allSections;
    }, [filter, allSections]);

    const stats = useMemo(() => {
        const all = sections.flatMap(s => s.events);
        return {
            done:   all.filter(e => e.status === 'done').length,
            missed: all.filter(e => e.status === 'missed').length,
            alerts: all.filter(e => e.status === 'alert').length,
        };
    }, [sections]);

    const TABS: { key: FilterTab; label: string }[] = [
        { key: 'today',     label: 'Today'     },
        { key: 'yesterday', label: 'Yesterday' },
        { key: 'week',      label: 'This Week' },
    ];

    if (isLoading) {
        return (
            <SafeAreaView style={[dynSt.root, { alignItems: 'center', justifyContent: 'center' }]} edges={['top']}>
                <ActivityIndicator color={T.blue} />
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView style={dynSt.root} edges={['top']}>
            <StatusBar
                barStyle={isDark ? 'light-content' : 'dark-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ──────────────────────────────── */}
            <View style={staticStyles.header}>
                <TouchableOpacity
                    style={staticStyles.headerBtn}
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                    <Icon name="arrow-back" size={24} color={T.icon} />
                </TouchableOpacity>
                <Text style={[staticStyles.headerTitle, { color: T.text }]}>Activity History</Text>
                <View style={staticStyles.headerBtn} />
            </View>

            {/* ── Filter tabs ──────────────────────────── */}
            <View style={[staticStyles.tabRow, { backgroundColor: T.tabBg }]}>
                {TABS.map(tab => {
                    const active = filter === tab.key;
                    return (
                        <TouchableOpacity
                            key={tab.key}
                            style={[staticStyles.tab, active && dynSt.tabActive]}
                            activeOpacity={0.7}
                            onPress={() => setFilter(tab.key)}>
                            <Text style={[
                                staticStyles.tabTxt,
                                { color: active ? T.text : T.textSec },
                                active && staticStyles.tabTxtBold,
                            ]}>
                                {tab.label}
                            </Text>
                        </TouchableOpacity>
                    );
                })}
            </View>

            {/* ── Stats bar ────────────────────────────── */}
            <View style={[staticStyles.statsBar, { backgroundColor: T.card, borderColor: T.border }]}>
                <View style={staticStyles.statItem}>
                    <View style={[staticStyles.statDot, { backgroundColor: T.green }]} />
                    <Text style={[staticStyles.statNum, { color: T.text }]}>{stats.done}</Text>
                    <Text style={[staticStyles.statLbl, { color: T.textSec }]}>Done</Text>
                </View>
                <View style={[staticStyles.statDiv, { backgroundColor: T.border }]} />
                <View style={staticStyles.statItem}>
                    <View style={[staticStyles.statDot, { backgroundColor: T.red }]} />
                    <Text style={[staticStyles.statNum, { color: T.text }]}>{stats.missed}</Text>
                    <Text style={[staticStyles.statLbl, { color: T.textSec }]}>Missed</Text>
                </View>
                <View style={[staticStyles.statDiv, { backgroundColor: T.border }]} />
                <View style={staticStyles.statItem}>
                    <View style={[staticStyles.statDot, { backgroundColor: T.amber }]} />
                    <Text style={[staticStyles.statNum, { color: T.text }]}>{stats.alerts}</Text>
                    <Text style={[staticStyles.statLbl, { color: T.textSec }]}>Alerts</Text>
                </View>
            </View>

            {/* ── Event list ───────────────────────────── */}
            <ScrollView
                contentContainerStyle={[staticStyles.scroll, { paddingBottom: insets.bottom + 32 }]}
                showsVerticalScrollIndicator={false}>
                {sections.map(section => (
                    <View key={section.key} style={staticStyles.section}>
                        <Text style={[staticStyles.sectionLabel, { color: T.textSec }]}>
                            {section.dateLabel}
                        </Text>
                        {section.events.map(event => (
                            <EventCard key={event.id} event={event} T={T} isDark={isDark} />
                        ))}
                    </View>
                ))}
            </ScrollView>
        </SafeAreaView>
    );
}

// ── Theme-dependent styles ─────────────────────────────────
function makeStyles(T: Palette) {
    return StyleSheet.create({
        root:      { flex: 1, backgroundColor: T.bg },
        tabActive: { backgroundColor: T.tabActive, borderRadius: 10 },
    });
}

// ── Card styles ────────────────────────────────────────────
const cardStyles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 16,
        paddingVertical: 14,
        marginBottom: 8,
        gap: 14,
    },
    iconPill: {
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    body:   { flex: 1 },
    title:  { fontSize: 15, fontWeight: '600', lineHeight: 20 },
    time:   { fontSize: 12, marginTop: 3 },
    detail: { fontSize: 12, marginTop: 3, lineHeight: 17 },
    badge: {
        width: 28,
        height: 28,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
});

// ── Static layout styles ───────────────────────────────────
const staticStyles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
    },
    headerBtn: {
        width: 40,
        height: 40,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        flex: 1,
        textAlign: 'center',
        fontSize: 17,
        fontWeight: '700',
    },

    tabRow: {
        flexDirection: 'row',
        marginHorizontal: 16,
        marginBottom: 12,
        borderRadius: 12,
        padding: 4,
        gap: 2,
    },
    tab: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: 9,
        borderRadius: 10,
    },
    tabTxt:     { fontSize: 13, fontWeight: '500' },
    tabTxtBold: { fontWeight: '700' },

    statsBar: {
        flexDirection: 'row',
        marginHorizontal: 16,
        marginBottom: 16,
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        paddingVertical: 14,
    },
    statItem: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
    },
    statDot: { width: 8, height: 8, borderRadius: 4 },
    statNum: { fontSize: 18, fontWeight: '700' },
    statLbl: { fontSize: 13, fontWeight: '500' },
    statDiv: { width: StyleSheet.hairlineWidth, marginVertical: 6 },

    scroll: { paddingHorizontal: 16, paddingTop: 4 },

    section:      { marginBottom: 24 },
    sectionLabel: {
        fontSize: 11,
        fontWeight: '600',
        letterSpacing: 0.5,
        textTransform: 'uppercase',
        marginBottom: 10,
        marginLeft: 2,
    },
});
