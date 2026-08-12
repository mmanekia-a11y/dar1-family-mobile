import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    Switch,
    Alert,
    Linking,
    Image,
    Modal,
    TextInput,
    KeyboardAvoidingView,
    Platform,
    ActivityIndicator,
} from 'react-native';
import { launchImageLibrary, launchCamera } from 'react-native-image-picker';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { MOCK_PROFILE, MOCK_FAMILY } from '../care/mockData';
import { useAuth } from '../contexts/AuthContext';
import { getDuressPhrase, saveDuressPhrase } from '../utils/storage';
import { api } from '../utils/apiClient';
import { formatPhoneNumber, toE164 } from '../utils/phoneUtils';
import RNFS from 'react-native-fs';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:         '#191B21',
    card:       '#191B21',
    border:     'rgba(255,255,255,0.07)',
    text:       '#FFFFFF',
    textSec:    '#6B7280',
    textDim:    '#374151',
    icon:       'rgba(255,255,255,0.78)',
    blue:       '#3B82F6',
    green:      '#22C55E',
    amber:      '#F59E0B',
    red:        '#EF4444',
    surface:    'rgba(255,255,255,0.05)',
    trackOff:   'rgba(255,255,255,0.12)',
    thumbColor: '#FFFFFF',
} as const;

const LIGHT = {
    bg:         '#f7f7f7',
    card:       '#ffffff',
    border:     'rgba(0,0,0,0.08)',
    text:       '#0F172A',
    textSec:    '#6B7280',
    textDim:    '#C4C8D0',
    icon:       'rgba(0,0,0,0.65)',
    blue:       '#3B82F6',
    green:      '#22C55E',
    amber:      '#F59E0B',
    red:        '#EF4444',
    surface:    'rgba(0,0,0,0.04)',
    trackOff:   'rgba(0,0,0,0.10)',
    thumbColor: '#FFFFFF',
} as const;

type Palette = Record<keyof typeof DARK, string>;

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Settings'>;
};

// ── Section header ────────────────────────────────────────
function Section({ title, T }: { title: string; T: Palette }) {
    return (
        <Text style={[staticStyles.sectionTitle, { color: T.textSec }]}>{title}</Text>
    );
}

// ── Toggle row ────────────────────────────────────────────
function ToggleRow({
    icon,
    label,
    sub,
    value,
    onValueChange,
    accent,
    isLast,
    T,
    styles,
}: {
    icon: string;
    label: string;
    sub?: string;
    value: boolean;
    onValueChange: (v: boolean) => void;
    accent: string;
    isLast?: boolean;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
}) {
    return (
        <View style={[styles.row, !isLast && styles.rowBorder]}>
            <Icon name={icon} size={22} color={value ? accent : T.icon} />
            <View style={staticStyles.rowMid}>
                <Text style={[staticStyles.rowLabel, { color: T.text }]}>{label}</Text>
                {sub ? <Text style={[staticStyles.rowSub, { color: T.textSec }]}>{sub}</Text> : null}
            </View>
            <Switch
                value={value}
                onValueChange={onValueChange}
                trackColor={{ false: T.trackOff, true: accent + '80' }}
                thumbColor={value ? accent : T.thumbColor}
                ios_backgroundColor={T.trackOff}
            />
        </View>
    );
}

// ── Nav row ───────────────────────────────────────────────
function NavRow({
    icon,
    label,
    sub,
    onPress,
    isLast,
    T,
    styles,
}: {
    icon: string;
    label: string;
    sub?: string;
    onPress: () => void;
    isLast?: boolean;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
}) {
    return (
        <TouchableOpacity
            style={[styles.row, !isLast && styles.rowBorder]}
            activeOpacity={0.65}
            onPress={onPress}>
            <Icon name={icon} size={22} color={T.icon} />
            <View style={staticStyles.rowMid}>
                <Text style={[staticStyles.rowLabel, { color: T.text }]}>{label}</Text>
                {sub ? <Text style={[staticStyles.rowSub, { color: T.textSec }]}>{sub}</Text> : null}
            </View>
            <Icon name="chevron-right" size={20} color={T.textDim} />
        </TouchableOpacity>
    );
}

// ── Screen ────────────────────────────────────────────────
export default function SettingsScreen({ navigation }: Props) {
    const insets       = useSafeAreaInsets();
    const { mode }     = useTheme();
    const T            = mode === 'light' ? LIGHT : DARK;
    const styles       = useMemo(() => makeStyles(T), [T]);

    const [sharing, setSharing]             = useState(MOCK_PROFILE.sharing);
    const [notifyMeds, setNotifyMeds]       = useState(true);
    const [notifyAppts, setNotifyAppts]     = useState(true);
    const [notifyActivity, setNotifyActivity] = useState(true);
    const [largeText, setLargeText]         = useState(false);
    const [duressPhrase, setDuressPhrase]   = useState('');

    useEffect(() => {
        getDuressPhrase().then(setDuressPhrase);
    }, []);

    const familySummary = useMemo(
        () => MOCK_FAMILY.filter(f => f.linked).map(f => f.name).join(', ') || 'None',
        [],
    );

    const { authState, updateProfile } = useAuth();

    const [profilePhotoUri, setProfilePhotoUri] = useState('');
    const [fullProfile, setFullProfile] = useState<any>(null);

    useEffect(() => {
        api.get('/users/me').then((user: any) => {
            setFullProfile(user);
            if (user?.profile_picture) {
                setProfilePhotoUri(`data:image/jpeg;base64,${user.profile_picture}`);
            }
        }).catch((e) => console.warn('[Settings] Failed to fetch /users/me:', e));
    }, []);

    const [editModalVisible, setEditModalVisible] = useState(false);
    const [displayName, setDisplayName] = useState(authState.responderProfile?.name ?? '');

    const handleProfileSaved = useCallback(async (updates: { name?: string; photoUri?: string; patch?: Record<string, any> }) => {
        if (updates.photoUri !== undefined) setProfilePhotoUri(updates.photoUri);
        if (updates.name !== undefined) {
            setDisplayName(updates.name);
            try {
                await updateProfile({ name: updates.name });
            } catch (e) {
                console.warn('[Settings] Failed to update profile name:', e);
            }
        }
        if (updates.patch) setFullProfile((prev: any) => prev ? { ...prev, ...updates.patch } : updates.patch);
    }, [updateProfile]);

    const onEditDuressPhrase = useCallback(() => {
        Alert.prompt(
            'Silent Safety Phrase',
            'Say this phrase to Dar1 to silently alert your family — it will sound like normal conversation to anyone nearby.\n\nCurrent: ' + (duressPhrase || 'not set'),
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Save',
                    onPress: (value?: string) => {
                        const phrase = value?.trim() ?? '';
                        saveDuressPhrase(phrase);
                        setDuressPhrase(phrase);
                    },
                },
            ],
            'plain-text',
            duressPhrase,
        );
    }, [duressPhrase]);

    const onSignOut = useCallback(() => {
        Alert.alert(
            'Sign Out',
            'Are you sure you want to sign out?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Sign Out',
                    style: 'destructive',
                    onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Login' }] }),
                },
            ],
        );
    }, [navigation]);

    return (
        <SafeAreaView style={[staticStyles.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ─────────────────────────────────── */}
            <View style={staticStyles.header}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[staticStyles.backBtn, { backgroundColor: T.surface }]}>
                    <Icon name="arrow-back" size={20} color={T.icon} />
                </TouchableOpacity>
                <View style={staticStyles.headerMid}>
                    <Text style={[staticStyles.headerTitle, { color: T.text }]}>Settings</Text>
                </View>
            </View>

            <ScrollView
                contentContainerStyle={[staticStyles.scroll, { paddingBottom: insets.bottom + 32 }]}
                showsVerticalScrollIndicator={false}>

                {/* ── Profile ────────────────────────────── */}
                <TouchableOpacity style={[styles.profileCard]} activeOpacity={0.8} onPress={() => setEditModalVisible(true)}>
                    <View style={staticStyles.avatarWrap}>
                        {profilePhotoUri
                            ? <Image source={{ uri: profilePhotoUri }} style={staticStyles.avatarImg} />
                            : <View style={[staticStyles.avatar, { backgroundColor: T.surface }]}>
                                <Text style={[staticStyles.avatarTxt, { color: T.text }]}>{displayName?.[0]}</Text>
                              </View>
                        }
                        <View style={[styles.avatarBadge]}>
                            <Icon name="camera-alt" size={10} color="#fff" />
                        </View>
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={[staticStyles.profileName, { color: T.text }]}>{displayName}</Text>
                        {/* {(fullProfile?.phone_number || fullProfile?.email) ? (
                            <Text style={[staticStyles.profileSub, { color: T.textSec }]}>
                                {fullProfile?.phone_number || fullProfile?.email}
                            </Text>
                        ) : null} */}
                    </View>
                    <Icon name="chevron-right" size={20} color={T.textDim} />
                </TouchableOpacity>

                {/* ── Invite ─────────────────────────────── */}
                <TouchableOpacity
                    style={[styles.inviteCard]}
                    activeOpacity={0.8}
                    onPress={() => navigation.navigate('CircleInvite')}>
                    <View style={styles.inviteIconWrap}>
                        <Icon name="person-add" size={22} color="#fff" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={[staticStyles.rowLabel, { color: T.text }]}>Invite Someone</Text>
                        <Text style={[staticStyles.rowSub, { color: T.textSec }]}>Add family, friends, or caregivers</Text>
                    </View>
                    <Icon name="chevron-right" size={20} color={T.textDim} />
                </TouchableOpacity>

                {/* ── Sharing with family ─────────────────── */}
                <Section title="SHARING WITH FAMILY" T={T} />
                <View style={styles.card}>
                    <ToggleRow
                        icon="assignment-turned-in"
                        label="Daily Routine"
                        sub={`Share your calendar`}
                        value={sharing.routines}
                        onValueChange={v => setSharing(s => ({ ...s, routines: v }))}
                        accent={T.blue}
                        T={T}
                        styles={styles}
                    />
                    <ToggleRow
                        icon="favorite"
                        label="Safe Score"
                        sub="Your safe score"
                        value={sharing.score}
                        onValueChange={v => setSharing(s => ({ ...s, score: v }))}
                        accent={T.blue}
                        T={T}
                        styles={styles}
                    />
                    <ToggleRow
                        icon="location-on"
                        label="Location"
                        sub="Where you are right now"
                        value={sharing.location}
                        onValueChange={v => setSharing(s => ({ ...s, location: v }))}
                        accent={T.green}
                        isLast
                        T={T}
                        styles={styles}
                    />
                </View>

                {/* ── Notifications ───────────────────────── */}
                <Section title="REMINDERS & ALERTS" T={T} />
                <View style={styles.card}>
                    <ToggleRow
                        icon="medication"
                        label="Medication Reminders"
                        sub="Alerts when it's time to take pills"
                        value={notifyMeds}
                        onValueChange={setNotifyMeds}
                        accent={T.blue}
                        T={T}
                        styles={styles}
                    />
                    <ToggleRow
                        icon="event"
                        label="Appointment Alerts"
                        sub="30 minutes before each appointment"
                        value={notifyAppts}
                        onValueChange={setNotifyAppts}
                        accent={T.blue}
                        T={T}
                        styles={styles}
                    />
                    <ToggleRow
                        icon="directions-walk"
                        label="Activity Check-Ins"
                        sub="Nudge if no movement detected"
                        value={notifyActivity}
                        onValueChange={setNotifyActivity}
                        accent={T.blue}
                        isLast
                        T={T}
                        styles={styles}
                    />
                </View>

                {/* ── Display ─────────────────────────────── */}
                <Section title="DISPLAY" T={T} />
                <View style={styles.card}>
                    <ToggleRow
                        icon="format-size"
                        label="Extra Large Text"
                        sub="Makes everything easier to read"
                        value={largeText}
                        onValueChange={setLargeText}
                        accent={T.blue}
                        isLast
                        T={T}
                        styles={styles}
                    />
                </View>

                {/* ── Emergency ───────────────────────────── */}
                <Section title="IN AN EMERGENCY" T={T} />
                <View style={styles.card}>
                    <NavRow
                        icon="people"
                        label="My People"
                        sub={`Configure access for your family`}
                        onPress={() => navigation.navigate('MyPeople')}
                        T={T}
                        styles={styles}
                    />
                    <NavRow
                        icon="local-hospital"
                        label="Medical ID"
                        sub="Blood type, allergies, conditions"
                        onPress={() => {}}
                        T={T}
                        styles={styles}
                    />
                    <NavRow
                        icon="record-voice-over"
                        label="Silent Safety Phrase"
                        sub={duressPhrase ? `"${duressPhrase}"` : 'Tap to set a phrase'}
                        onPress={onEditDuressPhrase}
                        isLast
                        T={T}
                        styles={styles}
                    />
                </View>

                {/* ── Support ─────────────────────────────── */}
                <Section title="SUPPORT" T={T} />
                <View style={styles.card}>
                    <NavRow
                        icon="headset-mic"
                        label="Contact Support"
                        sub="We're here to help"
                        onPress={() => Linking.openURL('mailto:support@dar1.ai')}
                        T={T}
                        styles={styles}
                    />
                    <NavRow
                        icon="privacy-tip"
                        label="Privacy Policy"
                        onPress={() => Linking.openURL('https://dar1.ai/privacy-policy')}
                        isLast
                        T={T}
                        styles={styles}
                    />
                </View>

                {/* ── Sign out ─────────────────────────────── */}
                <TouchableOpacity
                    style={[styles.signOutBtn]}
                    activeOpacity={0.8}
                    onPress={onSignOut}>
                    <Icon name="logout" size={18} color={T.red} />
                    <Text style={[staticStyles.signOutTxt, { color: T.red }]}>Sign Out</Text>
                </TouchableOpacity>

            </ScrollView>

            <EditProfileModal
                visible={editModalVisible}
                profile={fullProfile ?? authState.responderProfile}
                initialPhotoUri={profilePhotoUri}
                onClose={() => setEditModalVisible(false)}
                onSaved={handleProfileSaved}
                T={T}
            />
        </SafeAreaView>
    );
}

// ── Theme-dependent styles ────────────────────────────────
function makeStyles(T: Palette) {
    return StyleSheet.create({
        profileCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: T.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: T.border,
            paddingHorizontal: 20,
            paddingVertical: 16,
            gap: 14,
            marginBottom: 24,
        },
        card: {
            backgroundColor: T.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: T.border,
            overflow: 'hidden',
            marginBottom: 10,
        },
        row: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 20,
            paddingVertical: 16,
            gap: 14,
        },
        rowBorder: {
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: T.border,
        },
        signOutBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            marginTop: 14,
            paddingVertical: 16,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: T.red + '40',
            backgroundColor: T.red + '0D',
        },
        inviteCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: T.card,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: T.border,
            paddingHorizontal: 20,
            paddingVertical: 16,
            gap: 14,
            marginBottom: 10,
        },
        inviteIconWrap: {
            width: 40,
            height: 40,
            borderRadius: 12,
            backgroundColor: T.green,
            alignItems: 'center',
            justifyContent: 'center',
        },
        avatarBadge: {
            position: 'absolute',
            bottom: -1,
            right: -3,
            width: 18,
            height: 18,
            borderRadius: 9,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: T.blue,
            borderWidth: 1.5,
            borderColor: T.card,
        },
    });
}

// ── Static styles ─────────────────────────────────────────
const staticStyles = StyleSheet.create({
    root: { flex: 1 },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        gap: 12,
    },
    backBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerMid: { flex: 1 },
    headerTitle: { fontSize: 19, fontWeight: '700' },

    scroll: { paddingHorizontal: 16, paddingTop: 6 },

    sectionTitle: {
        fontSize: 11,
        fontWeight: '700',
        letterSpacing: 1.5,
        textTransform: 'uppercase',
        marginBottom: 8,
        marginTop: 20,
        marginLeft: 4,
    },

    avatarWrap: { position: 'relative', width: 44, height: 44 },
    avatarImg: { width: 44, height: 44, borderRadius: 22 },
    avatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarTxt: { fontSize: 18, fontWeight: '700' },
    nameRow: { flexDirection: 'row', alignItems: 'center' },
    profileName: { fontSize: 16, fontWeight: '700' },
    profileSub:  { fontSize: 13, marginTop: 3 },

    rowMid:  { flex: 1 },
    rowLabel: { fontSize: 15, fontWeight: '500' },
    rowSub:   { fontSize: 13, marginTop: 3 },

    signOutTxt: { fontSize: 15, fontWeight: '600' },
});

// ── Edit Profile Modal ────────────────────────────────────

function FieldRow({
    label, value, onChangeText, placeholder, keyboardType, isLast, T,
}: {
    label: string; value: string; onChangeText: (t: string) => void;
    placeholder?: string; keyboardType?: any; isLast?: boolean; T: Palette;
}) {
    return (
        <View style={[mStyles.fieldRow, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }]}>
            <Text style={[mStyles.fieldLabel, { color: T.textSec }]}>{label}</Text>
            <TextInput
                style={[mStyles.fieldInput, { color: T.text }]}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={T.textSec}
                keyboardType={keyboardType}
                autoCapitalize="none"
            />
        </View>
    );
}

function EditProfileModal({
    visible, profile, initialPhotoUri, onClose, onSaved, T,
}: {
    visible: boolean;
    profile: any;
    initialPhotoUri: string;
    onClose: () => void;
    onSaved: (updates: { name?: string; photoUri?: string; patch?: Record<string, any> }) => void;
    T: Palette;
}) {
    const [name,  setName]  = useState('');
    const [phone, setPhone] = useState('');
    const [email, setEmail] = useState('');
    const [dob,   setDob]   = useState('');
    const [gender, setGender] = useState('');
    const [photoUri,    setPhotoUri]    = useState('');
    const [photoBase64, setPhotoBase64] = useState<string | 'REMOVE' | null>(null);
    const [saving, setSaving] = useState(false);

    const { allMemberships, activeMembership, switchCircle } = useAuth();

    // Parse ISO datetime to YYYY-MM-DD for display
    const parseDob = (raw: string | null | undefined): string => {
        if (!raw) return '';
        return raw.length >= 10 ? raw.slice(0, 10) : raw;
    };

    useEffect(() => {
        if (visible) {
            console.log('[EditProfileModal] visible, initializing form state from profile:', profile);
            setName(profile?.name ?? '');
            setPhone(formatPhoneNumber(profile?.phone_number ?? ''));
            setEmail(profile?.email ?? '');
            setDob(parseDob(profile?.date_of_birth));
            setGender(profile?.gender ?? '');
            setPhotoUri(initialPhotoUri);
            setPhotoBase64(null);
        }
    }, [visible, profile, initialPhotoUri]);

    const pickPhoto = async (source: 'camera' | 'library') => {
        const result = source === 'camera'
            ? await launchCamera({ mediaType: 'photo', quality: 0.8, maxWidth: 400, maxHeight: 400 })
            : await launchImageLibrary({ mediaType: 'photo', quality: 0.8, maxWidth: 400, maxHeight: 400 });
        if (result.didCancel || !result.assets?.[0]?.uri) return;
        const uri = result.assets[0].uri!;
        const base64 = await RNFS.readFile(uri.replace('file://', ''), 'base64');
        setPhotoUri(`data:image/jpeg;base64,${base64}`);
        setPhotoBase64(base64);
    };

    const onPhotoPress = () => Alert.alert('Profile Photo', undefined, [
        { text: 'Take Photo',          onPress: () => pickPhoto('camera') },
        { text: 'Choose from Library', onPress: () => pickPhoto('library') },
        ...(photoUri ? [{ text: 'Remove Photo', style: 'destructive' as const, onPress: () => { setPhotoUri(''); setPhotoBase64('REMOVE'); } }] : []),
        { text: 'Cancel', style: 'cancel' },
    ]);

    const onSave = async () => {
        const phoneStarted = phone.replace(/\D/g, '').replace(/^1/, '').length > 0;
        if (phoneStarted && !toE164(phone)) {
            Alert.alert('Error', 'Enter a complete 10-digit phone number, or clear it entirely.');
            return;
        }
        setSaving(true);
        try {
            const patch: Record<string, any> = {};
            console.log('[EditProfileModal] onSave — profile snapshot:', { name: profile?.name, phone_number: profile?.phone_number, email: profile?.email, gender: profile?.gender, dob: profile?.date_of_birth });
            console.log('[EditProfileModal] onSave — form state:', { name, phone, email, gender, dob });
            if (name.trim()  !== (profile?.name  ?? '')) patch.name  = name.trim();
            if (toE164(phone) !== (profile?.phone_number ?? '')) patch.phone_number = toE164(phone);
            if (email.trim() !== (profile?.email ?? '')) patch.email = email.trim();
            const origDob = parseDob(profile?.date_of_birth);
            if (dob.trim() !== origDob) patch.date_of_birth = dob.trim() ? `${dob.trim()}T00:00:00Z` : null;
            if (gender       !== (profile?.gender ?? ''))        patch.gender = gender || null;
            if (photoBase64 === 'REMOVE') patch.profile_picture = null;
            else if (photoBase64)         patch.profile_picture = photoBase64;

            console.log('[EditProfileModal] patch keys:', Object.keys(patch));
            if (Object.keys(patch).length > 0) {
                const res = await api.patch('/users/me', patch);
                console.log('[EditProfileModal] patch response:', res);
            } else {
                console.log('[EditProfileModal] no changes detected, skipping API call');
            }

            onSaved({
                name:     patch.name,
                photoUri: photoBase64 === 'REMOVE' ? '' : (photoBase64 ? photoUri : undefined),
                patch,
            });
            onClose();
        } catch (err: any) {
            console.error('[EditProfileModal] onSave failed:', err);
            Alert.alert('Error', err?.message || 'Could not save changes. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
            <SafeAreaView style={{ flex: 1, backgroundColor: T.bg }}>
                {/* Header */}
                <View style={[mStyles.modalHeader, { borderBottomColor: T.border }]}>
                    <TouchableOpacity onPress={onClose} style={mStyles.headerBtn}>
                        <Text style={{ color: T.blue, fontSize: 16 }}>Cancel</Text>
                    </TouchableOpacity>
                    <Text style={[mStyles.modalTitle, { color: T.text }]}>Edit Profile</Text>
                    <TouchableOpacity onPress={onSave} disabled={saving} style={[mStyles.headerBtn, { alignItems: 'flex-end' }]}>
                        {saving
                            ? <ActivityIndicator size="small" color={T.green} />
                            : <Text style={{ color: T.green, fontSize: 16, fontWeight: '600' }}>Save</Text>}
                    </TouchableOpacity>
                </View>

                <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
                    <ScrollView contentContainerStyle={mStyles.modalContent} keyboardShouldPersistTaps="handled">

                        {/* Photo */}
                        <TouchableOpacity style={mStyles.photoSection} onPress={onPhotoPress} activeOpacity={0.8}>
                            {photoUri
                                ? <Image source={{ uri: photoUri }} style={mStyles.photoCircle} />
                                : <View style={[mStyles.photoCircle, mStyles.photoPlaceholder, { backgroundColor: T.surface }]}>
                                    <Icon name="person" size={36} color={T.textSec} />
                                  </View>}
                            <View style={[mStyles.cameraBadge, { backgroundColor: T.blue }]}>
                                <Icon name="camera-alt" size={14} color="#fff" />
                            </View>
                            <Text style={[mStyles.photoLabel, { color: T.textSec }]}>Change Photo</Text>
                        </TouchableOpacity>

                        {/* Info fields */}
                        <View style={[mStyles.section, { backgroundColor: T.card, borderColor: T.border }]}>
                            <FieldRow label="Name"  value={name}  onChangeText={setName}  placeholder="Your name"      T={T} isLast />
                        </View>

                        <View style={[mStyles.section, { backgroundColor: T.card, borderColor: T.border }]}>
                            <FieldRow label="Mobile"        value={phone} onChangeText={t => setPhone(p => formatPhoneNumber(t, p))} placeholder="+1 555 000 0000" keyboardType="phone-pad"    T={T} />
                            <FieldRow label="Email"         value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" T={T} isLast />
                        </View>

                        {/* Safety Group */}
                        {allMemberships.length > 0 && (
                            <>
                                <Text style={[staticStyles.sectionTitle, { color: T.textSec, marginLeft: 4 }]}>SAFETY GROUPS WITH MY RESPONDER(S)</Text>
                                <Text style={[mStyles.groupHint, { color: T.textSec }]}>
                                    Choose the group whose responders receive your SOS call for emergency assistance. It won't go to all groups.
                                </Text>
                                <View style={[mStyles.section, { backgroundColor: T.card, borderColor: T.border }]}>
                                    {allMemberships.map((m, i) => (
                                        <TouchableOpacity
                                            key={m.org_id}
                                            style={[mStyles.genderRow, i < allMemberships.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }]}
                                            onPress={() => switchCircle(m.org_id)}
                                            activeOpacity={0.7}>
                                            <Text style={[mStyles.genderLabel, { color: T.text }]}>{m.org_name}</Text>
                                            {activeMembership?.org_id === m.org_id && <Icon name="check" size={18} color={T.green} />}
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            </>
                        )}

                    </ScrollView>
                </KeyboardAvoidingView>
            </SafeAreaView>
        </Modal>
    );
}

const mStyles = StyleSheet.create({
    modalHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 16, paddingVertical: 14,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    modalTitle: { fontSize: 17, fontWeight: '700' },
    headerBtn:  { minWidth: 64 },
    modalContent: { paddingHorizontal: 16, paddingTop: 28, paddingBottom: 60 },
    photoSection: { alignItems: 'center', marginBottom: 32 },
    photoCircle:  { width: 84, height: 84, borderRadius: 42 },
    photoPlaceholder: { alignItems: 'center', justifyContent: 'center' },
    cameraBadge: {
        position: 'absolute', top: 60, left: '55%',
        width: 26, height: 26, borderRadius: 13,
        alignItems: 'center', justifyContent: 'center',
    },
    photoLabel: { fontSize: 13, fontWeight: '500', marginTop: 8 },
    section: {
        borderRadius: 12, borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden', marginBottom: 20,
    },
    fieldRow: {
        flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 16, paddingVertical: 13, gap: 12,
    },
    fieldLabel: { width: 110, fontSize: 14, fontWeight: '500' },
    fieldInput: { flex: 1, fontSize: 15, paddingVertical: 2 },
    genderRow: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 16, paddingVertical: 15,
    },
    genderLabel: { fontSize: 15 },
    groupHint: { fontSize: 12, marginLeft: 4, marginBottom: 8, lineHeight: 16 },
});
