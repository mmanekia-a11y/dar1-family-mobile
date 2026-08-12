import React, { useState, useCallback, useEffect } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    Switch,
    ActivityIndicator,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getCircleMembers } from '../utils/circleApi';
import type { CircleMember } from '../types';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:          '#191B21',
    card:        '#191B21',
    border:      'rgba(255,255,255,0.07)',
    text:        '#FFFFFF',
    textSec:     '#6B7280',
    textDim:     '#374151',
    icon:        'rgba(255,255,255,0.78)',
    accent:      '#FFFFFF',           // active state: white in dark mode
    accentFg:    '#191B21',           // text on accent bg
    accentSub:   'rgba(255,255,255,0.12)', // subtle active tint
    surface:     'rgba(255,255,255,0.05)',
    trackColor:  'rgba(255,255,255,0.12)',
    thumbColor:  '#FFFFFF',
} as const;

const LIGHT = {
    bg:          '#f7f7f7',
    card:        '#ffffff',
    border:      'rgba(0,0,0,0.08)',
    text:        '#0F172A',
    textSec:     '#6B7280',
    textDim:     '#C4C8D0',
    icon:        'rgba(0,0,0,0.65)',
    accent:      '#0F172A',           // active state: near-black in light mode
    accentFg:    '#FFFFFF',           // text on accent bg
    accentSub:   'rgba(0,0,0,0.07)', // subtle active tint
    surface:     '#F3F4F6',
    trackColor:  'rgba(0,0,0,0.10)',
    thumbColor:  '#FFFFFF',
} as const;

type Palette = Record<keyof typeof DARK, string>;

const AVATAR_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0891B2'];

function circleMemberToPerson(m: CircleMember, idx: number): Person {
    const initials = m.name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2);
    return {
        id: m.user_id,
        name: m.name,
        relation: m.relation ?? (m.member_type === 'responder' ? 'Responder' : 'Care Circle'),
        initials,
        color: AVATAR_COLORS[idx % AVATAR_COLORS.length],
        permissions: { location: true, vitals: true, calendar: true, activity: true, alerts: true, mediWallet: false },
    };
}

// ── Types ─────────────────────────────────────────────────
type PermissionKey = 'location' | 'vitals' | 'calendar' | 'activity' | 'alerts' | 'mediWallet';

interface Person {
    id: string;
    name: string;
    relation: string;
    initials: string;
    color: string;
    permissions: Record<PermissionKey, boolean>;
}

const PERMISSION_META: { key: PermissionKey; icon: string; label: string; desc: string }[] = [
    { key: 'location',   icon: 'location-on',         label: 'Location',         desc: 'Current address & GPS' },
    { key: 'vitals',     icon: 'favorite',             label: 'Health Vitals',    desc: 'Heart rate, O₂, sleep & more' },
    { key: 'calendar',   icon: 'event',                label: 'Calendar',         desc: 'Appointments & routine' },
    { key: 'activity',   icon: 'timeline',             label: 'Activity History', desc: 'Daily movement & check-ins' },
    { key: 'alerts',     icon: 'notifications-active', label: 'Emergency Alerts', desc: 'SOS & fall detection alerts' },
    { key: 'mediWallet', icon: 'medication',           label: 'Medi-Wallet',      desc: 'Medications & prescriptions' },
];

const INITIAL_PEOPLE: Person[] = [
    {
        id: 'p1',
        name: 'Sarah',
        relation: 'Daughter · Primary Caregiver',
        initials: 'S',
        color: '#4F46E5',
        permissions: { location: true, vitals: true, calendar: true, activity: true, alerts: true, mediWallet: false },
    },
    {
        id: 'p2',
        name: 'Michael',
        relation: 'Son',
        initials: 'M',
        color: '#059669',
        permissions: { location: true, vitals: true, calendar: false, activity: true, alerts: true, mediWallet: false },
    },
    {
        id: 'p3',
        name: 'Dr. Patel',
        relation: 'Physician',
        initials: 'P',
        color: '#D97706',
        permissions: { location: false, vitals: true, calendar: true, activity: false, alerts: false, mediWallet: true },
    },
    {
        id: 'p4',
        name: 'Lisa',
        relation: 'Neighbor & Friend',
        initials: 'L',
        color: '#DB2777',
        permissions: { location: true, vitals: false, calendar: false, activity: false, alerts: false, mediWallet: false },
    },
];

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'MyPeople'>;
};

// ── Permission toggle row ──────────────────────────────────
function PermissionRow({
    item,
    value,
    onChange,
    T,
    isLast,
}: {
    item: typeof PERMISSION_META[number];
    value: boolean;
    onChange: (v: boolean) => void;
    T: Palette;
    isLast: boolean;
}) {
    return (
        <View style={[permStyles.permRow, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }]}>
            <View style={[permStyles.permIconWrap, { backgroundColor: value ? T.accentSub : T.surface }]}>
                <Icon name={item.icon} size={16} color={value ? T.accent : T.textDim} />
            </View>
            <View style={permStyles.permMid}>
                <Text style={[permStyles.permLabel, { color: value ? T.text : T.textSec }]}>{item.label}</Text>
                <Text style={[permStyles.permDesc, { color: T.textSec }]}>{item.desc}</Text>
            </View>
            <Switch
                value={value}
                onValueChange={onChange}
                trackColor={{ false: T.trackColor, true: T.accentSub }}
                thumbColor={value ? T.accent : T.thumbColor}
                ios_backgroundColor={T.trackColor}
            />
        </View>
    );
}

// ── Person card ────────────────────────────────────────────
function PersonCard({
    person,
    onTogglePermission,
    navigation,
    T,
}: {
    person: Person;
    onTogglePermission: (id: string, key: PermissionKey, val: boolean) => void;
    navigation: NativeStackNavigationProp<RootStackParamList, 'MyPeople'>;
    T: Palette;
}) {
    const [expanded, setExpanded] = useState(false);

    const activeCount = Object.values(person.permissions).filter(Boolean).length;
    const total = PERMISSION_META.length;

    return (
        <View style={[cardStyles.card, { backgroundColor: T.card, borderColor: T.border }]}>
            {/* ── Person header row ── */}
            <View style={cardStyles.personRow}>
                <TouchableOpacity
                    style={cardStyles.personRowInner}
                    activeOpacity={0.7}
                    onPress={() => setExpanded(e => !e)}>
                    <View style={[cardStyles.avatar, { backgroundColor: person.color }]}>
                        <Text style={cardStyles.avatarTxt}>{person.initials}</Text>
                    </View>
                    <View style={cardStyles.personMid}>
                        <Text style={[cardStyles.personName, { color: T.text }]}>{person.name}</Text>
                        <Text style={[cardStyles.personRelation, { color: T.textSec }]}>{person.relation}</Text>
                    </View>
                    <View style={cardStyles.personRight}>
                        <Text style={[cardStyles.countTxt, { color: T.textSec }]}>
                            {activeCount}/{total}
                        </Text>
                        <Icon
                            name={expanded ? 'expand-less' : 'expand-more'}
                            size={20}
                            color={T.textDim}
                            style={{ marginLeft: 6 }}
                        />
                    </View>
                </TouchableOpacity>
                {/* <TouchableOpacity
                    style={[cardStyles.dmBtn, { backgroundColor: T.surface }]}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    onPress={() => navigation.navigate('DirectChat', {
                        personId: person.id,
                        personName: person.name,
                        personInitials: person.initials,
                        personColor: person.color,
                        personRelation: person.relation,
                    })}>
                    <Icon name="chat-bubble-outline" size={16} color={T.textSec} />
                </TouchableOpacity> */}
            </View>

            {/* ── Collapsed summary pills ── */}
            {!expanded && (
                <View style={cardStyles.pillsRow}>
                    {PERMISSION_META.map(m => {
                        const on = person.permissions[m.key];
                        return (
                            <TouchableOpacity
                                key={m.key}
                                activeOpacity={0.7}
                                onPress={() => onTogglePermission(person.id, m.key, !on)}
                                style={[
                                    cardStyles.pill,
                                    {
                                        backgroundColor: on ? T.accentSub : T.surface,
                                        borderColor: on ? T.accent + '30' : T.border,
                                    },
                                ]}>
                                <Text style={[cardStyles.pillTxt, { color: on ? T.accent : T.textDim }]}>
                                    {m.label}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            )}

            {/* ── Expanded permission toggles ── */}
            {expanded && (
                <View style={[cardStyles.permSection, { borderTopColor: T.border }]}>
                    {PERMISSION_META.map((item, idx) => (
                        <PermissionRow
                            key={item.key}
                            item={item}
                            value={person.permissions[item.key]}
                            onChange={v => onTogglePermission(person.id, item.key, v)}
                            T={T}
                            isLast={idx === PERMISSION_META.length - 1}
                        />
                    ))}

                </View>
            )}
        </View>
    );
}

// ── Screen ─────────────────────────────────────────────────
export default function MyPeopleScreen({ navigation }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const { activeMembership } = useAuth();

    const [people, setPeople] = useState<Person[]>(INITIAL_PEOPLE);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        const orgId = activeMembership?.org_id;
        if (!orgId) return;
        setLoading(true);
        getCircleMembers(orgId)
            .then(members => setPeople(members.map(circleMemberToPerson)))
            .catch((e) => console.warn('[MyPeople] getCircleMembers failed:', e))
            .finally(() => setLoading(false));
    }, [activeMembership?.org_id]);

    const handleToggle = useCallback((personId: string, key: PermissionKey, val: boolean) => {
        setPeople(prev =>
            prev.map(p =>
                p.id === personId
                    ? { ...p, permissions: { ...p.permissions, [key]: val } }
                    : p,
            ),
        );
    }, []);

    const totalPeople = people.length;
    const fullAccessCount = people.filter(p =>
        Object.values(p.permissions).every(Boolean),
    ).length;

    return (
        <SafeAreaView style={[screenStyles.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ─────────────────────────────────── */}
            <View style={screenStyles.header}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[screenStyles.backBtn, { backgroundColor: T.surface }]}>
                    <Icon name="arrow-back" size={20} color={T.icon} />
                </TouchableOpacity>
                <View style={screenStyles.headerMid}>
                    <Text style={[screenStyles.headerTitle, { color: T.text }]}>My People</Text>
                    <Text style={[screenStyles.headerSub, { color: T.textSec }]}>
                        {totalPeople} people · {fullAccessCount} full access
                    </Text>
                </View>
                {/* <TouchableOpacity
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[screenStyles.addBtn, { backgroundColor: '#3B5BFF' }]}
                    onPress={() => navigation.navigate('MessagingInbox')}>
                    <Icon name="chat-bubble" size={18} color="#FFF" />
                </TouchableOpacity> */}
                <TouchableOpacity
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[screenStyles.addBtn, { backgroundColor: T.surface }]}
                    onPress={() => navigation.navigate('CircleInvite')}>
                    <Icon name="person-add" size={20} color={T.icon} />
                </TouchableOpacity>
            </View>

            <ScrollView
                contentContainerStyle={[screenStyles.scroll, { paddingBottom: insets.bottom + 32 }]}
                showsVerticalScrollIndicator={false}>

                {/* ── Info bar ───────────────────────────── */}
                <View style={[screenStyles.infoBar, { backgroundColor: T.surface, borderColor: T.border }]}>
                    <Icon name="info-outline" size={15} color={T.textSec} />
                    <Text style={[screenStyles.infoTxt, { color: T.textSec }]}>
                        Tap pills to toggle access, or expand a person for full controls.
                    </Text>
                </View>

                {/* ── People list ────────────────────────── */}
                {loading ? (
                    <ActivityIndicator color={T.textSec} style={{ marginTop: 32 }} />
                ) : (
                    people.map(p => (
                        <PersonCard
                            key={p.id}
                            person={p}
                            onTogglePermission={handleToggle}
                            navigation={navigation}
                            T={T}
                        />
                    ))
                )}

            </ScrollView>
        </SafeAreaView>
    );
}

// ── Styles ─────────────────────────────────────────────────
const screenStyles = StyleSheet.create({
    root:  { flex: 1 },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        gap: 12,
    },
    backBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    addBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerMid:   { flex: 1 },
    headerTitle: { fontSize: 19, fontWeight: '700' },
    headerSub:   { fontSize: 12, marginTop: 2 },

    scroll: { paddingHorizontal: 16, paddingTop: 4, gap: 10 },

    infoBar: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 12,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 14,
        paddingVertical: 11,
        marginBottom: 4,
    },
    infoTxt: { flex: 1, fontSize: 13 },

});

const cardStyles = StyleSheet.create({
    card: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    personRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingRight: 12,
        paddingVertical: 14,
        gap: 8,
    },
    personRowInner: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    dmBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarTxt: { color: '#FFF', fontSize: 18, fontWeight: '700' },
    personMid: { flex: 1 },
    personName:     { fontSize: 16, fontWeight: '600' },
    personRelation: { fontSize: 12, marginTop: 2 },
    personRight: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    countPill: {
        borderRadius: 10,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    countTxt: { fontSize: 12, fontWeight: '400' },

    pillsRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 6,
        paddingHorizontal: 16,
        paddingBottom: 14,
    },
    pill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        borderRadius: 8,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    pillTxt: { fontSize: 11, fontWeight: '500' },
    noneText: { fontSize: 13 },

    permSection: {
        borderTopWidth: StyleSheet.hairlineWidth,
    },
});

const permStyles = StyleSheet.create({
    permRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 13,
        gap: 12,
    },
    permIconWrap: {
        width: 32,
        height: 32,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    permMid:  { flex: 1 },
    permLabel: { fontSize: 14, fontWeight: '600' },
    permDesc:  { fontSize: 12, marginTop: 2 },
});
