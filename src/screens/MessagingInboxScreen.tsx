import React, { useCallback, useEffect, useState } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    RefreshControl,
    ActivityIndicator,
    Image,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getCircleMembers } from '../utils/circleApi';
import { useUnreadCounts } from '../utils/useUnreadCounts';
import type { CircleMember } from '../types';

const DARK = {
    bg:       '#191B21',
    card:     '#191B21',
    border:   'rgba(255,255,255,0.07)',
    text:     '#FFFFFF',
    textSec:  '#6B7280',
    icon:     'rgba(255,255,255,0.78)',
    surface:  'rgba(255,255,255,0.05)',
    divider:  'rgba(255,255,255,0.05)',
} as const;

const LIGHT = {
    bg:       '#f7f7f7',
    card:     '#ffffff',
    border:   'rgba(0,0,0,0.08)',
    text:     '#0F172A',
    textSec:  '#6B7280',
    icon:     'rgba(0,0,0,0.65)',
    surface:  'rgba(0,0,0,0.04)',
    divider:  'rgba(0,0,0,0.05)',
} as const;

type Palette = Record<keyof typeof DARK, string>;

const AVATAR_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0891B2', '#7C3AED'];

type MemberRow = {
    id: string;
    name: string;
    relation: string;
    initials: string;
    color: string;
    photoUri: string | null;
};

// Mirrors the dashboard's profileImageSrc / mobile's profileImageUri — profile_picture
// comes back as raw base64 (no data: prefix) or already as a data:/http(s) URL.
function profileImageUri(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (raw.startsWith('data:') || raw.startsWith('http')) return raw;
    if (raw.startsWith('/9j/'))   return `data:image/jpeg;base64,${raw}`;
    if (raw.startsWith('iVBOR')) return `data:image/png;base64,${raw}`;
    if (raw.startsWith('R0lGO')) return `data:image/gif;base64,${raw}`;
    return `data:image/jpeg;base64,${raw}`;
}

function memberToRow(m: CircleMember, idx: number): MemberRow {
    const initials = m.name.split(' ').map(w => w[0] ?? '').join('').toUpperCase().slice(0, 2);
    return {
        id: m.user_id,
        name: m.name,
        relation: m.relation ?? m.roles?.[0] ?? 'Member',
        initials,
        color: AVATAR_COLORS[idx % AVATAR_COLORS.length],
        photoUri: profileImageUri(m.profile_picture),
    };
}

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'MessagingInbox'>;
};

function GroupAvatarCluster({ members, T }: { members: MemberRow[]; T: Palette }) {
    const visible = members.slice(0, 4);
    return (
        <View style={styles.cluster}>
            {visible.map((m, i) => (
                <View
                    key={m.id}
                    style={[
                        styles.clusterAvatar,
                        {
                            backgroundColor: m.color,
                            marginLeft: i === 0 ? 0 : -10,
                            zIndex: visible.length - i,
                            borderColor: T.card,
                        },
                    ]}>
                    {m.photoUri
                        ? <Image source={{ uri: m.photoUri }} style={styles.clusterPhoto} />
                        : <Text style={styles.clusterTxt}>{m.initials}</Text>}
                </View>
            ))}
        </View>
    );
}

function UnreadBadge({ count }: { count: number }) {
    if (count <= 0) return null;
    return (
        <View style={styles.unreadBadge}>
            <Text style={styles.unreadBadgeTxt}>{count > 9 ? '9+' : count}</Text>
        </View>
    );
}

export default function MessagingInboxScreen({ navigation }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const { activeMembership, authState } = useAuth();
    const myId = authState.responderProfile?.id;

    const [people, setPeople] = useState<MemberRow[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);

    const { groupUnread, directUnread, refresh: refreshUnread } = useUnreadCounts(people.map(p => p.id));
    // Re-check unread counts whenever the inbox regains focus (e.g. coming back from a chat).
    useFocusEffect(useCallback(() => { refreshUnread(); }, [refreshUnread]));

    const fetchPeople = useCallback((opts?: { isRefresh?: boolean }) => {
        const orgId = activeMembership?.org_id;
        if (!orgId) return;
        if (opts?.isRefresh) setRefreshing(true);
        else setLoading(true);
        getCircleMembers(orgId)
            .then(members => setPeople(
                members
                    .filter(m => m.user_id !== myId)
                    .map(memberToRow),
            ))
            .catch((e) => console.warn('[MessagingInbox] getCircleMembers failed:', e))
            .finally(() => {
                if (opts?.isRefresh) setRefreshing(false);
                else setLoading(false);
            });
    }, [activeMembership?.org_id, myId]);

    useEffect(() => { fetchPeople(); }, [fetchPeople]);

    return (
        <SafeAreaView style={[styles.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ── */}
            <View style={styles.header}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[styles.backBtn, { backgroundColor: T.surface }]}>
                    <Icon name="arrow-back" size={20} color={T.icon} />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { color: T.text }]}>Messages</Text>
            </View>

            <ScrollView
                contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => fetchPeople({ isRefresh: true })}
                        tintColor={T.textSec}
                    />
                }>

                {/* ── Section label ── */}
                <Text style={[styles.sectionLabel, { color: T.textSec }]}>GROUP</Text>

                {/* ── Group Chat card ── */}
                <TouchableOpacity
                    style={[styles.card, styles.personRow, { backgroundColor: T.card, borderColor: T.border }]}
                    activeOpacity={0.7}
                    onPress={() => navigation.navigate('GroupChat')}>
                    <GroupAvatarCluster members={people} T={T} />
                    <View style={styles.rowMid}>
                        <Text style={[styles.rowName, { color: T.text }]}>My People</Text>
                        <Text style={[styles.rowPreview, { color: T.textSec }]} numberOfLines={1}>
                            {people.length > 0 ? `${people.length + 1} members` : 'Group chat'}
                        </Text>
                    </View>
                    <View style={styles.rowRight}>
                        <UnreadBadge count={groupUnread} />
                        <Icon name="chevron-right" size={18} color={T.textSec} style={{ marginTop: 2 }} />
                    </View>
                </TouchableOpacity>

                {/* ── Section label ── */}
                {(loading || people.length > 0) && (
                    <Text style={[styles.sectionLabel, { color: T.textSec, marginTop: 24 }]}>DIRECT</Text>
                )}

                {/* ── Loading state ── */}
                {loading && (
                    <ActivityIndicator color={T.textSec} style={{ marginTop: 12 }} />
                )}

                {/* ── Individual rows ── */}
                {!loading && people.length > 0 && (
                    <View style={[styles.card, { backgroundColor: T.card, borderColor: T.border }]}>
                        {people.map((p, i) => (
                            <React.Fragment key={p.id}>
                                {i > 0 && <View style={[styles.divider, { backgroundColor: T.divider }]} />}
                                <TouchableOpacity
                                    style={styles.personRow}
                                    activeOpacity={0.7}
                                    onPress={() => navigation.navigate('DirectChat', {
                                        personId: p.id,
                                        personName: p.name,
                                        personInitials: p.initials,
                                        personColor: p.color,
                                        personRelation: p.relation,
                                        personPhotoUri: p.photoUri,
                                    })}>
                                    <View style={[styles.avatar, { backgroundColor: p.color }]}>
                                        {p.photoUri
                                            ? <Image source={{ uri: p.photoUri }} style={styles.avatarPhoto} />
                                            : <Text style={styles.avatarTxt}>{p.initials}</Text>}
                                    </View>
                                    <View style={styles.rowMid}>
                                        <Text style={[styles.rowName, { color: T.text }]}>{p.name}</Text>
                                        {/* <Text style={[styles.rowPreview, { color: T.textSec }]} numberOfLines={1}>
                                            {p.relation}
                                        </Text> */}
                                    </View>
                                    <View style={styles.rowRight}>
                                        <UnreadBadge count={directUnread[p.id] ?? 0} />
                                        <Icon name="chevron-right" size={18} color={T.textSec} style={{ marginTop: 2 }} />
                                    </View>
                                </TouchableOpacity>
                            </React.Fragment>
                        ))}
                    </View>
                )}

            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    root:  { flex: 1 },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        gap: 14,
    },
    backBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: { fontSize: 19, fontWeight: '700' },

    scroll: { paddingHorizontal: 16, paddingTop: 4 },

    sectionLabel: {
        fontSize: 11,
        fontWeight: '600',
        letterSpacing: 0.8,
        marginBottom: 8,
        marginLeft: 4,
    },

    card: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },

    // Group row
    cluster: { flexDirection: 'row', alignItems: 'center' },
    clusterAvatar: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
    },
    clusterTxt: { color: '#FFF', fontSize: 11, fontWeight: '700' },
    clusterPhoto: { width: 36, height: 36, borderRadius: 18 },

    // Shared row layout (group + person)
    personRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 12,
    },
    avatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarTxt: { color: '#FFF', fontSize: 17, fontWeight: '700' },
    avatarPhoto: { width: 44, height: 44, borderRadius: 22 },

    rowMid:     { flex: 1 },
    rowName:    { fontSize: 15, fontWeight: '600' },
    rowPreview: { fontSize: 13, marginTop: 2 },
    rowRight:   { flexDirection: 'row', alignItems: 'center', gap: 8 },
    rowTime:    { fontSize: 11 },

    unreadBadge: {
        minWidth: 20,
        height: 20,
        borderRadius: 10,
        paddingHorizontal: 5,
        backgroundColor: '#EF4444',
        alignItems: 'center',
        justifyContent: 'center',
    },
    unreadBadgeTxt: { color: '#FFF', fontSize: 11, fontWeight: '700' },

    divider: { height: StyleSheet.hairlineWidth, marginLeft: 72 },
});
