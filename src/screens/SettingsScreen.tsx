import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    Switch,
    Alert,
    TextInput,
    Vibration,
    Linking,
    Image,
    ActivityIndicator,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { getBackgroundListener } from '../utils/BackgroundListener';
import { getCheckInEnabled, saveCheckInEnabled, getDemoMode, saveDemoMode } from '../utils/storage';
import { api } from '../utils/apiClient';

type RootStackParamList = {
    Settings: undefined;
    Login: undefined;
    LoneWorker: undefined;
    IncidentHistory: undefined;
    MedicalID: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

/** Shape returned by GET /api/v1/users/me */
interface UserOut {
    id: string;
    name?: string;
    full_name?: string;
    email?: string;
    role?: string;
    /** Raw base64 JPEG string (starts with /9j/) or a URL */
    profile_picture?: string;
    profile_picture_url?: string;
    avatar_url?: string;
    photo_url?: string;
    phone?: string;
    organization?: { name?: string };
    is_active?: boolean;
    last_seen?: string;
}

/**
 * Accepts a URL or a raw base64 string and returns a value
 * suitable for React Native's Image `uri` prop.
 */
function toImageUri(value: string | null | undefined): string | null {
    if (!value) return null;
    // Already a proper URI
    if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('data:')) {
        return value;
    }
    // Raw base64 JPEG (/9j/...) or PNG (iVBOR...) → wrap in data URI
    const mime = value.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
    return `data:${mime};base64,${value}`;
}

const CHECK_IN_INTERVALS = [
    { label: '2 min', value: 2 },
    { label: '5 min', value: 5 },
    { label: '10 min', value: 10 },
    { label: '15 min', value: 15 },
];

const SOS_COUNTDOWNS = [
    { label: '3 s', value: 3 },
    { label: '5 s', value: 5 },
    { label: '10 s', value: 10 },
];

export default function SettingsScreen({ navigation }: Props) {
    const { authState, logout } = useAuth();
    const { colors, mode, toggleTheme } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    // ── User Profile State ─────────────────────────────────
    const [userProfile, setUserProfile] = useState<UserOut | null>(null);
    const [profileLoading, setProfileLoading] = useState(false);
    const [imageError, setImageError] = useState(false);

    // Fallback display values (used while loading or if fetch fails)
    const fallbackName =
        (authState as any).responderProfile?.name ||
        (authState as any).user?.name ||
        (authState as any).name ||
        (authState as any).email?.split('@')[0] ||
        'Lone Worker';
    const fallbackEmail =
        (authState as any).user?.email ||
        (authState as any).email ||
        '';

    // Resolved display values (prefer fresh API data)
    const displayName = userProfile?.full_name || userProfile?.name || fallbackName;
    const displayEmail = userProfile?.email || fallbackEmail;
    const displayRole = userProfile?.role
        ? userProfile.role.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())
        : '';
    const displayOrg = userProfile?.organization?.name;

    // Resolve avatar — prefer raw base64, then URL fields
    const rawAvatar = !imageError
        ? (userProfile?.profile_picture ||
            userProfile?.profile_picture_url ||
            userProfile?.avatar_url ||
            userProfile?.photo_url ||
            null)
        : null;
    const avatarUrl = toImageUri(rawAvatar);

    // ── Fetch user from API ────────────────────────────────
    useEffect(() => {
        let cancelled = false;

        setProfileLoading(true);
        api.get<UserOut>('/users/me')
            .then(res => {
                if (cancelled) return;
                // apiClient may return the data directly or wrapped
                const data = (res as any)?.data ?? res;
                console.log("data", data);
                if (data && typeof data === 'object' && data.id) {
                    setUserProfile(data as UserOut);
                }
            })
            .catch(err => {
                if (cancelled) return;
                console.warn('[Settings] Failed to fetch user profile:', err?.message);
            })
            .finally(() => {
                if (!cancelled) setProfileLoading(false);
            });

        return () => { cancelled = true; };
    }, []);

    // ── Settings State ─────────────────────────────────────
    const [fallDetectionEnabled, setFallDetectionEnabled] = useState(true);
    const [checkInEnabled, setCheckInEnabled] = useState(true);
    const [checkInInterval, setCheckInInterval] = useState(5);
    const [sosCountdown, setSosCountdown] = useState(5);
    const [notifSound, setNotifSound] = useState(true);
    const [notifVibration, setNotifVibration] = useState(true);
    const [notifEnabled, setNotifEnabled] = useState(true);
    const [highAccuracy, setHighAccuracy] = useState(true);
    const [backgroundLocation, setBackgroundLocation] = useState(true);
    const [contactName, setContactName] = useState('');
    const [contactPhone, setContactPhone] = useState('');
    const [editingContact, setEditingContact] = useState(false);
    const [panicPhrases, setPanicPhrases] = useState<string[]>([]);
    const [newPhrase, setNewPhrase] = useState('');
    const [demoMode, setDemoMode] = useState(false);

    useEffect(() => {
        const listener = getBackgroundListener();
        setPanicPhrases(listener.getPhrases());
        getCheckInEnabled().then(setCheckInEnabled);
        getDemoMode().then(setDemoMode);
    }, []);

    const addPanicPhrase = useCallback(async () => {
        const phrase = newPhrase.trim();
        if (!phrase) return;
        const listener = getBackgroundListener();
        await listener.addPhrase(phrase);
        setPanicPhrases(listener.getPhrases());
        setNewPhrase('');
        Vibration.vibrate(50);
    }, [newPhrase]);

    const removePanicPhrase = useCallback(async (phrase: string) => {
        Alert.alert('Remove Phrase', `Remove "${phrase}" from panic detection?`, [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Remove', style: 'destructive', onPress: async () => {
                    const listener = getBackgroundListener();
                    await listener.removePhrase(phrase);
                    setPanicPhrases(listener.getPhrases());
                },
            },
        ]);
    }, []);

    const handleSaveContact = useCallback(() => {
        if (!contactName.trim() && !contactPhone.trim()) return;
        setEditingContact(false);
        Vibration.vibrate(50);
    }, [contactName, contactPhone]);

    const handleSignOut = useCallback(async () => {
        Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Sign Out', style: 'destructive', onPress: async () => {
                    await logout();
                    navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
                },
            },
        ]);
    }, [logout, navigation]);

    const Section = ({ title }: { title: string }) => (
        <Text style={styles.sectionTitle}>{title}</Text>
    );

    const Row = ({
        label, right, onPress, border = true,
    }: { label: string; right: React.ReactNode; onPress?: () => void; border?: boolean }) => {
        const content = (
            <View style={[styles.row, border && styles.rowBorder]}>
                <Text style={styles.rowLabel}>{label}</Text>
                {right}
            </View>
        );
        return onPress
            ? <TouchableOpacity onPress={onPress} activeOpacity={0.7}>{content}</TouchableOpacity>
            : <>{content}</>;
    };

    // Initials avatar fallback
    const initials = displayName
        .split(' ')
        .map((n: string) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
                    <Icon name="arrow-back-ios" size={22} color={colors.text} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Settings</Text>
                <View style={{ width: 36 }} />
            </View>

            <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>

                {/* USER PROFILE */}
                <Section title="USER PROFILE" />
                <View style={styles.card}>
                    <View style={styles.profileCard}>
                        {/* Avatar: image or initials */}
                        <View style={styles.avatarWrapper}>
                            {profileLoading ? (
                                <View style={styles.avatarBase}>
                                    <ActivityIndicator size="small" color={colors.accent} />
                                </View>
                            ) : avatarUrl ? (
                                <Image
                                    source={{ uri: avatarUrl }}
                                    style={styles.avatarImage}
                                    onError={() => setImageError(true)}
                                />
                            ) : (
                                <View style={styles.avatarBase}>
                                    <Text style={styles.avatarText}>{initials}</Text>
                                </View>
                            )}
                            {/* Online indicator dot */}
                            <View style={styles.onlineDot} />
                        </View>

                        {/* Name / email / role */}
                        <View style={styles.profileInfo}>
                            <Text style={styles.profileName} numberOfLines={1}>{displayName}</Text>
                            {displayEmail ? (
                                <Text style={styles.profileEmail} numberOfLines={1}>{displayEmail}</Text>
                            ) : null}
                            <View style={styles.profileBadgeRow}>
                                {displayRole ? (
                                    <View style={styles.roleBadge}>
                                        <Text style={styles.roleBadgeText}>{displayRole}</Text>
                                    </View>
                                ) : null}
                                {displayOrg ? (
                                    <View style={[styles.roleBadge, { backgroundColor: `${colors.accent}15` }]}>
                                        <Icon name="business" size={10} color={colors.accent} />
                                        <Text style={[styles.roleBadgeText, { color: colors.accent }]}>{displayOrg}</Text>
                                    </View>
                                ) : null}
                            </View>
                        </View>

                        {/* Refresh button */}
                        <TouchableOpacity
                            onPress={() => {
                                setImageError(false);
                                setProfileLoading(true);
                                api.get<UserOut>('/users/me')
                                    .then(res => {
                                        const data = (res as any)?.data ?? res;
                                        if (data?.id) setUserProfile(data as UserOut);
                                    })
                                    .catch(() => { })
                                    .finally(() => setProfileLoading(false));
                            }}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                            <Icon name="refresh" size={20} color={colors.textMuted} />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* APPEARANCE */}
                <Text style={styles.sectionTitle}>APPEARANCE</Text>
                <View style={styles.card}>
                    <View style={styles.row}>
                        <Text style={styles.rowLabel}>Dark Mode</Text>
                        <Switch
                            value={mode === 'dark'}
                            onValueChange={toggleTheme}
                            trackColor={{ false: colors.borderStrong, true: `${colors.accent}80` }}
                            thumbColor={mode === 'dark' ? colors.accent : colors.textMuted}
                        />
                    </View>
                    <View style={[styles.row, styles.rowBorder]}>
                        <Text style={styles.rowLabel}>Show Demo</Text>
                        <Switch
                            value={demoMode}
                            onValueChange={v => { setDemoMode(v); saveDemoMode(v); }}
                            trackColor={{ false: colors.borderStrong, true: `${colors.accent}80` }}
                            thumbColor={demoMode ? colors.accent : colors.textMuted}
                        />
                    </View>
                </View>

                {/* EMERGENCY CONTACTS */}
                <Section title="EMERGENCY CONTACTS" />
                <View style={styles.card}>
                    {!editingContact ? (
                        <>
                            <Row
                                label={contactName || 'Primary Responder'}
                                right={
                                    <View style={styles.rowMeta}>
                                        <Text style={styles.rowMetaText}>{contactPhone || 'Not set'}</Text>
                                        <Icon name="chevron-right" size={18} color={colors.textDisabled} />
                                    </View>
                                }
                                onPress={() => setEditingContact(true)}
                                border={false}
                            />
                            {contactPhone.trim().length > 0 && (
                                <TouchableOpacity style={[styles.row, styles.rowBorder]} onPress={() => Linking.openURL(`tel:${contactPhone}`)} activeOpacity={0.7}>
                                    <Text style={[styles.rowLabel, { color: colors.accentGreen }]}>Test Call</Text>
                                    <Icon name="call" size={18} color={colors.accentGreen} />
                                </TouchableOpacity>
                            )}
                        </>
                    ) : (
                        <View style={styles.editPad}>
                            <TextInput style={styles.input} placeholder="Contact name" placeholderTextColor={colors.textDisabled} value={contactName} onChangeText={setContactName} />
                            <View style={[styles.input, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginTop: 10 }]}>
                                <Icon name="phone" size={16} color={colors.textMuted} />
                                <TextInput style={{ flex: 1, color: colors.text, fontSize: 14 }} placeholder="Phone number" placeholderTextColor={colors.textDisabled} value={contactPhone} onChangeText={setContactPhone} keyboardType="phone-pad" />
                            </View>
                            <View style={styles.editActions}>
                                <TouchableOpacity style={styles.cancelBtn} onPress={() => setEditingContact(false)}>
                                    <Text style={styles.cancelBtnText}>Cancel</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.saveBtn} onPress={handleSaveContact}>
                                    <Text style={styles.saveBtnText}>Save</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    )}
                </View>

                {/* APP PREFERENCES */}
                <Section title="APP PREFERENCES" />
                <View style={styles.card}>
                    <Row
                        label="Check-in Interval"
                        border={false}
                        right={
                            <View style={styles.seg}>
                                {CHECK_IN_INTERVALS.map(opt => (
                                    <TouchableOpacity key={opt.value} style={[styles.segBtn, checkInInterval === opt.value && styles.segBtnActive]} onPress={() => { setCheckInInterval(opt.value); Vibration.vibrate(30); }}>
                                        <Text style={[styles.segText, checkInInterval === opt.value && styles.segTextActive]}>{opt.label}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        }
                    />
                    <Row
                        label="SOS Countdown"
                        right={
                            <View style={styles.seg}>
                                {SOS_COUNTDOWNS.map(opt => (
                                    <TouchableOpacity key={opt.value} style={[styles.segBtn, sosCountdown === opt.value && styles.segBtnRed]} onPress={() => { setSosCountdown(opt.value); Vibration.vibrate(30); }}>
                                        <Text style={[styles.segText, sosCountdown === opt.value && styles.segTextActive]}>{opt.label}</Text>
                                    </TouchableOpacity>
                                ))}
                            </View>
                        }
                    />
                    <Row label="Check-in Reminders" right={<Switch value={checkInEnabled} onValueChange={v => { setCheckInEnabled(v); saveCheckInEnabled(v); }} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={checkInEnabled ? colors.accent : colors.textMuted} />} />
                    <Row label="Fall Detection" right={<Switch value={fallDetectionEnabled} onValueChange={setFallDetectionEnabled} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={fallDetectionEnabled ? colors.accent : colors.textMuted} />} />
                    <Row label="Push Notifications" right={<Switch value={notifEnabled} onValueChange={setNotifEnabled} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={notifEnabled ? colors.accent : colors.textMuted} />} />
                    <Row label="Sound Alerts" right={<Switch value={notifSound} onValueChange={setNotifSound} disabled={!notifEnabled} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={notifSound && notifEnabled ? colors.accent : colors.textMuted} />} />
                    <Row label="Vibration" right={<Switch value={notifVibration} onValueChange={setNotifVibration} disabled={!notifEnabled} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={notifVibration && notifEnabled ? colors.accent : colors.textMuted} />} />
                    <Row label="High-Accuracy GPS" right={<Switch value={highAccuracy} onValueChange={setHighAccuracy} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={highAccuracy ? colors.accent : colors.textMuted} />} />
                    <Row label="Background Location" right={<Switch value={backgroundLocation} onValueChange={setBackgroundLocation} trackColor={{ false: colors.bg, true: `${colors.accent}50` }} thumbColor={backgroundLocation ? colors.accent : colors.textMuted} />} />
                </View>

                {/* PANIC PHRASES */}
                <Section title="PANIC PHRASES" />
                <View style={styles.card}>
                    {panicPhrases.length === 0 && (
                        <View style={[styles.row, { justifyContent: 'center' }]}>
                            <Text style={styles.emptyText}>No phrases configured</Text>
                        </View>
                    )}
                    {panicPhrases.map((phrase, index) => (
                        <View key={phrase} style={[styles.row, index > 0 && styles.rowBorder]}>
                            <Text style={[styles.rowLabel, { fontStyle: 'italic' }]}>"{phrase}"</Text>
                            <TouchableOpacity onPress={() => removePanicPhrase(phrase)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                <Icon name="close" size={16} color={colors.textMuted} />
                            </TouchableOpacity>
                        </View>
                    ))}
                    <View style={[styles.row, panicPhrases.length > 0 && styles.rowBorder]}>
                        <TextInput style={styles.phraseInput} placeholder='Add phrase e.g. "help me"' placeholderTextColor={colors.textDisabled} value={newPhrase} onChangeText={setNewPhrase} onSubmitEditing={addPanicPhrase} returnKeyType="done" />
                        <TouchableOpacity onPress={addPanicPhrase} disabled={!newPhrase.trim()} style={[styles.addBtn, !newPhrase.trim() && { opacity: 0.3 }]}>
                            <Icon name="add" size={18} color="#fff" />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* MY SAFETY DATA */}
                <Section title="MY SAFETY DATA" />
                <View style={styles.card}>
                    <Row label="Medical ID" right={<Icon name="chevron-right" size={20} color={colors.textDisabled} />} onPress={() => navigation.navigate('MedicalID')} border={false} />
                    <Row label="Incident History" right={<Icon name="chevron-right" size={20} color={colors.textDisabled} />} onPress={() => navigation.navigate('IncidentHistory')} />
                </View>

                {/* SUPPORT */}
                <Section title="SUPPORT" />
                <View style={styles.card}>
                    <Row label="Contact Support" right={<Icon name="chevron-right" size={20} color={colors.textDisabled} />} onPress={() => Linking.openURL('mailto:support@mantle.app')} border={false} />
                    <Row label="Privacy Policy" right={<Icon name="chevron-right" size={20} color={colors.textDisabled} />} onPress={() => Linking.openURL('https://mantle.app/privacy')} />
                </View>

                {/* SIGN OUT */}
                <TouchableOpacity style={styles.signOutBtn} onPress={handleSignOut} activeOpacity={0.8}>
                    <Icon name="logout" size={18} color={colors.accentRed} />
                    <Text style={styles.signOutText}>Sign Out</Text>
                </TouchableOpacity>

                <View style={{ height: 48 }} />
            </ScrollView>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.bg },

        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 56,
            paddingHorizontal: 20,
            paddingBottom: 14,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        backBtn: { padding: 4, width: 36 },
        headerTitle: { fontSize: 17, fontWeight: '700', color: colors.text },

        scroll: { flex: 1 },
        scrollContent: { paddingHorizontal: 20, paddingTop: 10 },

        sectionTitle: {
            fontSize: 11,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 1.5,
            marginBottom: 8,
            marginTop: 24,
            textTransform: 'uppercase',
        },

        card: {
            backgroundColor: colors.bgCard,
            borderRadius: 14,
            overflow: 'hidden',
            borderWidth: colors.isDark ? 0 : 1,
            borderColor: colors.border,
        },

        // ── Profile Card ─────────────────────────────────────
        profileCard: {
            flexDirection: 'row',
            alignItems: 'center',
            padding: 16,
            gap: 14,
        },
        avatarWrapper: {
            position: 'relative',
        },
        avatarBase: {
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.borderStrong,
            alignItems: 'center',
            justifyContent: 'center',
        },
        avatarImage: {
            width: 56,
            height: 56,
            borderRadius: 28,
            backgroundColor: colors.borderStrong,
        },
        avatarText: { fontSize: 20, fontWeight: '700', color: colors.text },
        onlineDot: {
            position: 'absolute',
            bottom: 1,
            right: 1,
            width: 13,
            height: 13,
            borderRadius: 7,
            backgroundColor: '#10b981',
            borderWidth: 2,
            borderColor: colors.bgCard,
        },
        profileInfo: {
            flex: 1,
            gap: 4,
        },
        profileName: {
            fontSize: 16,
            fontWeight: '700',
            color: colors.text,
        },
        profileEmail: {
            fontSize: 13,
            color: colors.textMuted,
        },
        profileBadgeRow: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 6,
            marginTop: 4,
        },
        roleBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: `${colors.accent}20`,
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 6,
        },
        roleBadgeText: {
            fontSize: 10,
            fontWeight: '700',
            color: colors.accent,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
        },

        row: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 14,
            paddingHorizontal: 16,
            gap: 12,
        },
        rowBorder: {
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
        },
        rowLabel: {
            flex: 1,
            fontSize: 15,
            color: colors.text,
            fontWeight: '500',
        },
        rowMeta: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
        },
        rowMetaText: {
            fontSize: 14,
            color: colors.textMuted,
        },

        // Segmented control
        seg: { flexDirection: 'row', gap: 4 },
        segBtn: {
            paddingVertical: 6,
            paddingHorizontal: 10,
            borderRadius: 8,
            backgroundColor: colors.bg,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        segBtnActive: { backgroundColor: `${colors.accent}22`, borderColor: colors.accent },
        segBtnRed: { backgroundColor: `${colors.accent}22`, borderColor: colors.accent },
        segText: { fontSize: 12, fontWeight: '600', color: colors.textMuted },
        segTextActive: { color: colors.isDark ? '#fff' : colors.accent },

        // Panic phrases
        phraseInput: { flex: 1, fontSize: 14, color: colors.text },
        addBtn: {
            width: 30,
            height: 30,
            borderRadius: 15,
            backgroundColor: colors.accentRed,
            alignItems: 'center',
            justifyContent: 'center',
        },
        emptyText: { fontSize: 13, color: colors.textDisabled },

        // Contact edit
        editPad: { padding: 16, gap: 0 },
        input: {
            backgroundColor: colors.bg,
            borderRadius: 10,
            paddingVertical: 12,
            paddingHorizontal: 12,
            color: colors.text,
            fontSize: 14,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        editActions: { flexDirection: 'row', gap: 8, marginTop: 12 },
        cancelBtn: {
            flex: 1, paddingVertical: 12, borderRadius: 10,
            borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center',
        },
        cancelBtnText: { fontSize: 14, fontWeight: '600', color: colors.textMuted },
        saveBtn: {
            flex: 2, paddingVertical: 12, borderRadius: 10,
            backgroundColor: colors.accent, alignItems: 'center',
        },
        saveBtnText: { fontSize: 14, fontWeight: '700', color: '#fff' },

        // Sign out
        signOutBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            marginTop: 32,
            paddingVertical: 16,
            borderRadius: 14,
            backgroundColor: `${colors.accentRed}30`,
            borderWidth: 1,
            borderColor: `${colors.accentRed}30`,
        },
        signOutText: { fontSize: 15, fontWeight: '700', color: colors.accentRed },
    });
}
