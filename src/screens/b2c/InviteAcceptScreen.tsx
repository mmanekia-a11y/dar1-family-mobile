import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
    View,
    Text,
    TextInput,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useTheme } from '../../contexts/ThemeContext';
import { useAuth } from '../../contexts/AuthContext';
import { getInviteInfoByCode, type InviteInfo } from '../../utils/circleApi';
import { requestPhoneOtp, type IdentifiedUser } from '../../utils/authService';
import { formatPhoneNumber, toE164 } from '../../utils/phoneUtils';
import type { RootStackParamList } from '../../../App';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:           '#191B21',
    card:         '#1E2028',
    border:       'rgba(255,255,255,0.07)',
    borderStrong: 'rgba(255,255,255,0.12)',
    text:         '#FFFFFF',
    textSec:      '#6B7280',
    textDim:      '#374151',
    icon:         'rgba(255,255,255,0.78)',
    primary:      '#3B82F6',
    primaryFg:    '#FFFFFF',
    primarySoft:  'rgba(59,130,246,0.12)',
    green:        '#22C55E',
    greenSoft:    'rgba(34,197,94,0.12)',
    input:        'rgba(255,255,255,0.06)',
    inputBorder:  'rgba(255,255,255,0.10)',
    inputLocked:  'rgba(255,255,255,0.03)',
    placeholder:  'rgba(255,255,255,0.25)',
    dotTrack:     'rgba(255,255,255,0.12)',
    red:          '#EF4444',
} as const;

const LIGHT = {
    bg:           '#f7f7f7',
    card:         '#ffffff',
    border:       'rgba(0,0,0,0.08)',
    borderStrong: 'rgba(0,0,0,0.14)',
    text:         '#0F172A',
    textSec:      '#6B7280',
    textDim:      '#C4C8D0',
    icon:         'rgba(0,0,0,0.65)',
    primary:      '#2563EB',
    primaryFg:    '#FFFFFF',
    primarySoft:  '#EFF6FF',
    green:        '#22C55E',
    greenSoft:    '#F0FDF4',
    input:        '#ffffff',
    inputBorder:  'rgba(0,0,0,0.12)',
    inputLocked:  'rgba(0,0,0,0.04)',
    placeholder:  'rgba(0,0,0,0.28)',
    dotTrack:     'rgba(0,0,0,0.10)',
    red:          '#DC2626',
} as const;

type Palette = Record<keyof typeof DARK, string>;

type Props = NativeStackScreenProps<RootStackParamList, 'InviteAccept'>;

type Step = 'code' | 'phone' | 'otp' | 'details' | 'success';
const DOT_STEPS: Step[] = ['code', 'phone', 'otp', 'details'];

export default function InviteAcceptScreen({ navigation, route }: Props) {
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const styles = useMemo(() => makeStyles(T), [T]);
    const { verifyPhoneIdentity, completeInviteSignup } = useAuth();

    const prefilledCode = route.params?.shortCode ?? '';
    const prefilledPhone = route.params?.phoneNumber ?? '';

    const [shortCode, setShortCode] = useState(prefilledCode);
    const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);
    const [step, setStep] = useState<Step>('code');

    const [phoneNumber, setPhoneNumber] = useState(formatPhoneNumber(prefilledPhone));
    const [otp, setOtp] = useState('');
    const [verificationToken, setVerificationToken] = useState('');
    const [userExists, setUserExists] = useState(false);
    const [identifiedUser, setIdentifiedUser] = useState<IdentifiedUser | null>(null);

    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [relation, setRelation] = useState('');
    const [careGroupName, setCareGroupName] = useState('');
    const [careSubjectName, setCareSubjectName] = useState('');
    const [careSubjectDob, setCareSubjectDob] = useState('');
    const [careSubjectNotes, setCareSubjectNotes] = useState('');

    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');

    const otpRef = useRef<TextInput>(null);
    const nameRef = useRef<TextInput>(null);
    const emailRef = useRef<TextInput>(null);
    const relationRef = useRef<TextInput>(null);
    const careGroupRef = useRef<TextInput>(null);
    const careSubjectRef = useRef<TextInput>(null);

    const isCreateInvite = inviteInfo?.is_bootstrap ?? false;
    const isPhoneLocked = !!inviteInfo?.phone_number;
    // If we already have this user's email on file, there's nothing missing to ask for.
    const emailOnFile = userExists && !!identifiedUser?.email;
    const stepIndex = DOT_STEPS.indexOf(step);

    useEffect(() => {
        if (prefilledCode) handleLookupCode(prefilledCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleLookupCode = useCallback(async (code?: string) => {
        const normalised = (code ?? shortCode).trim().toUpperCase();
        if (normalised.length < 4) { setError('Enter the invite code you received.'); return; }
        setIsLoading(true);
        setError('');
        try {
            const info = await getInviteInfoByCode(normalised);
            setInviteInfo(info);
            setShortCode(normalised);
            if (info.relation) setRelation(info.relation);
            if (info.phone_number) setPhoneNumber(formatPhoneNumber(info.phone_number));
            if (info.email) setEmail(info.email);
            setStep('phone');
        } catch {
            setError('Invalid or expired invite code.');
        } finally {
            setIsLoading(false);
        }
    }, [shortCode]);

    const handleRequestPhoneOtp = useCallback(async () => {
        const cleaned = toE164(phoneNumber);
        if (!cleaned) { setError('Please enter a complete 10-digit phone number.'); return; }
        setIsLoading(true);
        setError('');
        try {
            await requestPhoneOtp(cleaned);
            setStep('otp');
            setTimeout(() => otpRef.current?.focus(), 100);
        } catch (err: any) {
            setError(err?.message || 'Failed to send code. Try again.');
        } finally {
            setIsLoading(false);
        }
    }, [phoneNumber]);

    // Verifies the OTP and identifies whether this phone belongs to an existing
    // account. Creates nothing — just unlocks the details step with the right
    // fields (and prefilled name/email for an existing user).
    const handleVerifyOtp = useCallback(async () => {
        if (otp.trim().length < 4) { setError('Please enter the code we sent you.'); return; }
        setIsLoading(true);
        setError('');
        try {
            const { userExists: exists, user, verificationToken: token } = await verifyPhoneIdentity(toE164(phoneNumber), otp.trim());
            setUserExists(exists);
            setIdentifiedUser(user);
            setVerificationToken(token);
            if (user?.name) setName(user.name);
            if (user?.email) setEmail(user.email);
            setStep('details');
            setTimeout(() => nameRef.current?.focus(), 100);
        } catch (err: any) {
            setError(err?.message || 'Verification failed. Check the code and try again.');
        } finally {
            setIsLoading(false);
        }
    }, [otp, phoneNumber, verifyPhoneIdentity]);

    const handleSubmit = useCallback(async () => {
        if (!name.trim()) { setError('Please enter your name.'); return; }
        if (isCreateInvite && !careGroupName.trim()) { setError('Please enter a name for your care group.'); return; }

        const careSubject = (isCreateInvite && careSubjectName.trim()) ? {
            name: careSubjectName.trim(),
            ...(careSubjectDob.trim() ? { date_of_birth: careSubjectDob.trim() } : {}),
            ...(careSubjectNotes.trim() ? { medical_notes: careSubjectNotes.trim() } : {}),
        } : undefined;

        setIsLoading(true);
        setError('');
        try {
            await completeInviteSignup({
                verificationToken,
                inviteCode: shortCode,
                name: name.trim(),
                email: email.trim() || undefined,
                careGroupName: isCreateInvite ? careGroupName.trim() : undefined,
                careSubject,
                relation: relation.trim() || undefined,
            });
            setStep('success');
        } catch (err: any) {
            if (err?.status === 401) {
                // Verification token expired (~15 min TTL) — the phone needs a fresh OTP.
                setError('Your verification expired. Please verify your phone again.');
                setOtp('');
                setStep('otp');
            } else {
                setError(err?.message || 'Something went wrong. Try again.');
            }
            setIsLoading(false);
        }
    }, [shortCode, name, email, relation, careGroupName, careSubjectName, careSubjectDob, careSubjectNotes, isCreateInvite, verificationToken, completeInviteSignup]);

    const handleDone = useCallback(() => {
        navigation.reset({ index: 0, routes: [{ name: 'Home' }] });
    }, [navigation]);

    const handleBack = useCallback(() => {
        if (step === 'details') {
            // The OTP was single-use and is already consumed — go back far enough
            // to request a fresh one rather than re-showing a dead code.
            setStep('phone');
            setOtp('');
            setVerificationToken('');
            setUserExists(false);
            setIdentifiedUser(null);
            setError('');
        } else if (step === 'otp') {
            setStep('phone');
            setOtp('');
            setError('');
        } else if (step === 'phone') {
            setStep('code');
            setInviteInfo(null);
            setError('');
        } else if (navigation.canGoBack()) {
            navigation.goBack();
        } else {
            navigation.navigate('Login');
        }
    }, [step, navigation]);

    // Heading copy
    const kicker = step === 'code' ? 'JOIN'
        : step === 'phone' ? 'VERIFY'
        : step === 'otp' ? 'VERIFICATION'
        : isCreateInvite ? 'CREATE GROUP' : 'JOIN GROUP';
    const title = step === 'code'
        ? 'Accept invite'
        : step === 'phone'
            ? 'Confirm your phone number'
            : step === 'otp'
                ? 'Enter the code'
                : inviteInfo
                    ? isCreateInvite
                        ? 'Create a care group'
                        : inviteInfo.org_name
                            ? `Join ${inviteInfo.org_name}`
                            : 'Join a care group'
                    : 'Your details';
    const subtitle = step === 'code'
        ? 'Enter the invite code you received.'
        : step === 'phone'
            ? 'We\'ll text you a one-time code to verify it\'s you. A phone number is required.'
            : step === 'otp'
                ? `Sent to ${phoneNumber}`
                : inviteInfo
                    ? isCreateInvite
                        ? userExists
                            ? 'Welcome back. Just name your new care group.'
                            : 'Set up your care group. You can add providers once it\'s created.'
                        : inviteInfo.org_name
                            ? `Invited to join ${inviteInfo.org_name}${inviteInfo.invited_by ? ` by ${inviteInfo.invited_by}` : ''}.`
                            : 'Invite accepted. Enter your details below.'
                    : '';

    const primaryLabel = step === 'code' ? 'Continue'
        : step === 'phone' ? 'Send Code'
        : step === 'otp' ? 'Verify'
        : isCreateInvite ? 'Create Care Group' : 'Join Care Group';

    const handlePrimary = useCallback(() => {
        if (step === 'code') handleLookupCode();
        else if (step === 'phone') handleRequestPhoneOtp();
        else if (step === 'otp') handleVerifyOtp();
        else handleSubmit();
    }, [step, handleLookupCode, handleRequestPhoneOtp, handleVerifyOtp, handleSubmit]);

    if (step === 'success') {
        const successTitle = isCreateInvite
            ? `${careGroupName.trim()} created`
            : `Added to ${inviteInfo?.org_name ?? 'your care group'}`;
        const successSubtitle = isCreateInvite
            ? 'Your care group is ready to go.'
            : 'You\'re all set — welcome aboard.';
        return (
            <SafeAreaView style={[staticStyles.container, { backgroundColor: T.bg }]} edges={['top', 'bottom']}>
                <StatusBar
                    barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                    backgroundColor={T.bg}
                />
                <View style={staticStyles.successWrap}>
                    <View style={[staticStyles.successIcon, { backgroundColor: T.greenSoft }]}>
                        <Icon name="check-circle" size={48} color={T.green} />
                    </View>
                    <Text style={[staticStyles.title, { color: T.text, textAlign: 'center' }]}>{successTitle}</Text>
                    <Text style={[staticStyles.subtitle, { color: T.textSec, textAlign: 'center' }]}>{successSubtitle}</Text>
                </View>
                <View style={[staticStyles.footer, { borderTopColor: T.border, backgroundColor: T.bg }]}>
                    <TouchableOpacity
                        style={[staticStyles.primaryBtn, { backgroundColor: T.primary }]}
                        onPress={handleDone}
                        activeOpacity={0.85}>
                        <Text style={[staticStyles.primaryBtnTxt, { color: T.primaryFg }]}>Continue</Text>
                        <Icon name="arrow-forward" size={20} color={T.primaryFg} />
                    </TouchableOpacity>
                </View>
            </SafeAreaView>
        );
    }

    return (
        <SafeAreaView style={[staticStyles.container, { backgroundColor: T.bg }]} edges={['top', 'bottom']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Top bar ── */}
            <View style={staticStyles.topBar}>
                <TouchableOpacity
                    onPress={handleBack}
                    style={[staticStyles.backBtn, { backgroundColor: T.card, borderColor: T.border }]}>
                    <Icon name="arrow-back" size={20} color={T.icon} />
                </TouchableOpacity>
                <View style={staticStyles.dots}>
                    {DOT_STEPS.map((_, i) => (
                        <View
                            key={i}
                            style={[
                                staticStyles.dot,
                                { backgroundColor: i <= stepIndex ? T.primary : T.dotTrack },
                                i === stepIndex && staticStyles.dotActive,
                            ]}
                        />
                    ))}
                </View>
                <View style={{ width: 36 }} />
            </View>

            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <ScrollView
                    contentContainerStyle={staticStyles.scroll}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled">

                    {/* ── Heading ── */}
                    <Text style={[staticStyles.kicker, { color: T.primary }]}>{kicker}</Text>
                    <Text style={[staticStyles.title, { color: T.text }]}>{title}</Text>
                    {subtitle ? (
                        <Text style={[staticStyles.subtitle, { color: T.textSec }]}>{subtitle}</Text>
                    ) : null}

                    {/* ── Code step ── */}
                    {step === 'code' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Invite code</Text>
                            <TextInput
                                style={[styles.input, staticStyles.codeInput, { color: T.text }]}
                                placeholder="ABC123"
                                placeholderTextColor={T.placeholder}
                                autoCapitalize="characters"
                                autoCorrect={false}
                                maxLength={6}
                                returnKeyType="done"
                                value={shortCode}
                                onChangeText={t => { setShortCode(t); setError(''); }}
                                onSubmitEditing={() => handleLookupCode()}
                            />
                            {error ? <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text> : null}
                        </>
                    )}

                    {/* ── Phone step ── */}
                    {step === 'phone' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Phone number</Text>
                            <TextInput
                                style={isPhoneLocked
                                    ? [styles.input, { backgroundColor: T.inputLocked, opacity: 0.6 }]
                                    : styles.input}
                                placeholder="+1 512 000 0000"
                                placeholderTextColor={T.placeholder}
                                keyboardType="phone-pad"
                                autoCapitalize="none"
                                autoCorrect={false}
                                returnKeyType="done"
                                editable={!isPhoneLocked}
                                value={phoneNumber}
                                onChangeText={t => { setPhoneNumber(p => formatPhoneNumber(t, p)); setError(''); }}
                                onSubmitEditing={handleRequestPhoneOtp}
                                autoFocus={!isPhoneLocked}
                            />
                            {error ? <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text> : null}
                        </>
                    )}

                    {/* ── OTP step ── */}
                    {step === 'otp' && (
                        <>
                            <TextInput
                                ref={otpRef}
                                style={[styles.input, staticStyles.otpInput, { color: T.text }]}
                                placeholder="000000"
                                placeholderTextColor={T.placeholder}
                                keyboardType="number-pad"
                                maxLength={6}
                                returnKeyType="done"
                                value={otp}
                                onChangeText={t => { setOtp(t); setError(''); }}
                                onSubmitEditing={handleVerifyOtp}
                            />
                            {error ? <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text> : null}
                        </>
                    )}

                    {/* ── Details step ── */}
                    {step === 'details' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Your name</Text>
                            <TextInput
                                ref={nameRef}
                                style={styles.input}
                                placeholder="Jane Smith"
                                placeholderTextColor={T.placeholder}
                                autoCapitalize="words"
                                autoCorrect={false}
                                returnKeyType="next"
                                value={name}
                                onChangeText={t => { setName(t); setError(''); }}
                                onSubmitEditing={() =>
                                    emailOnFile
                                        ? (isCreateInvite ? careGroupRef.current?.focus() : relationRef.current?.focus())
                                        : emailRef.current?.focus()
                                }
                            />

                            {!emailOnFile && (
                                <>
                                    <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                        Email{' '}
                                        <Text style={[staticStyles.optionalTxt, { color: T.textSec }]}>(optional)</Text>
                                    </Text>
                                    <TextInput
                                        ref={emailRef}
                                        style={styles.input}
                                        placeholder="you@example.com"
                                        placeholderTextColor={T.placeholder}
                                        keyboardType="email-address"
                                        autoCapitalize="none"
                                        autoCorrect={false}
                                        returnKeyType="next"
                                        value={email}
                                        onChangeText={t => { setEmail(t); setError(''); }}
                                        onSubmitEditing={() =>
                                            isCreateInvite
                                                ? careGroupRef.current?.focus()
                                                : relationRef.current?.focus()
                                        }
                                    />
                                </>
                            )}

                            {!isCreateInvite && (
                                <>
                                    <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                        Your relation{' '}
                                        <Text style={[staticStyles.optionalTxt, { color: T.textSec }]}>(optional)</Text>
                                    </Text>
                                    <TextInput
                                        ref={relationRef}
                                        style={styles.input}
                                        placeholder="e.g. daughter, neighbor, friend"
                                        placeholderTextColor={T.placeholder}
                                        autoCapitalize="words"
                                        autoCorrect={false}
                                        returnKeyType="done"
                                        value={relation}
                                        onChangeText={t => { setRelation(t); setError(''); }}
                                        onSubmitEditing={handleSubmit}
                                    />
                                </>
                            )}

                            {isCreateInvite && (
                                <>
                                    <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Care group name</Text>
                                    <TextInput
                                        ref={careGroupRef}
                                        style={styles.input}
                                        placeholder="The Johnsons"
                                        placeholderTextColor={T.placeholder}
                                        autoCapitalize="words"
                                        autoCorrect={false}
                                        returnKeyType="next"
                                        value={careGroupName}
                                        onChangeText={t => { setCareGroupName(t); setError(''); }}
                                        onSubmitEditing={() => careSubjectRef.current?.focus()}
                                    />

                                    <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                        Care recipient name{' '}
                                        <Text style={[staticStyles.optionalTxt, { color: T.textSec }]}>(optional)</Text>
                                    </Text>
                                    <TextInput
                                        ref={careSubjectRef}
                                        style={styles.input}
                                        placeholder="e.g. Mom, Dad"
                                        placeholderTextColor={T.placeholder}
                                        autoCapitalize="words"
                                        autoCorrect={false}
                                        returnKeyType="next"
                                        value={careSubjectName}
                                        onChangeText={t => { setCareSubjectName(t); setError(''); }}
                                        onSubmitEditing={handleSubmit}
                                    />

                                    {careSubjectName.trim().length > 0 && (
                                        <>
                                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                                Date of birth{' '}
                                                <Text style={[staticStyles.optionalTxt, { color: T.textSec }]}>(optional)</Text>
                                            </Text>
                                            <TextInput
                                                style={styles.input}
                                                placeholder="YYYY-MM-DD"
                                                placeholderTextColor={T.placeholder}
                                                autoCapitalize="none"
                                                autoCorrect={false}
                                                returnKeyType="next"
                                                value={careSubjectDob}
                                                onChangeText={t => { setCareSubjectDob(t); setError(''); }}
                                            />

                                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                                Medical notes{' '}
                                                <Text style={[staticStyles.optionalTxt, { color: T.textSec }]}>(optional)</Text>
                                            </Text>
                                            <TextInput
                                                style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]}
                                                placeholder="Any relevant health info"
                                                placeholderTextColor={T.placeholder}
                                                autoCapitalize="sentences"
                                                autoCorrect
                                                multiline
                                                returnKeyType="done"
                                                value={careSubjectNotes}
                                                onChangeText={t => { setCareSubjectNotes(t); setError(''); }}
                                            />
                                        </>
                                    )}
                                </>
                            )}

                            {error ? (
                                <View>
                                    <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text>
                                    {(error.includes('Sign in') || error.includes('registered')) && (
                                        <TouchableOpacity
                                            style={staticStyles.switchLink}
                                            onPress={() => navigation.navigate('Login')}>
                                            <Text style={[staticStyles.switchTxt, { color: T.primary }]}>
                                                Go to Sign In
                                            </Text>
                                        </TouchableOpacity>
                                    )}
                                </View>
                            ) : null}
                        </>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>

            {/* ── Footer CTA ── */}
            <View style={[staticStyles.footer, { borderTopColor: T.border, backgroundColor: T.bg }]}>
                <TouchableOpacity
                    style={[staticStyles.primaryBtn, { backgroundColor: T.primary },
                        isLoading && staticStyles.primaryBtnDisabled]}
                    onPress={handlePrimary}
                    disabled={isLoading}
                    activeOpacity={0.85}>
                    {isLoading ? (
                        <ActivityIndicator color={T.primaryFg} />
                    ) : (
                        <>
                            <Text style={[staticStyles.primaryBtnTxt, { color: T.primaryFg }]}>
                                {primaryLabel}
                            </Text>
                            <Icon name="arrow-forward" size={20} color={T.primaryFg} />
                        </>
                    )}
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

function makeStyles(T: Palette) {
    return StyleSheet.create({
        input: {
            backgroundColor: T.input,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: T.inputBorder,
            paddingHorizontal: 16,
            paddingVertical: 14,
            fontSize: 15,
            color: T.text,
            marginBottom: 4,
        },
    });
}

const staticStyles = StyleSheet.create({
    container: { flex: 1 },

    topBar: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 10,
        gap: 12,
    },
    backBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dots: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
    dot: { width: 24, height: 5, borderRadius: 3 },
    dotActive: { width: 32 },

    scroll: { paddingHorizontal: 24, paddingTop: 8, paddingBottom: 24 },

    kicker:   { fontSize: 11, fontWeight: '800', letterSpacing: 1.5, marginBottom: 8 },
    title:    { fontSize: 26, fontWeight: '800', marginBottom: 6, lineHeight: 32 },
    subtitle: { fontSize: 14, lineHeight: 22, marginBottom: 28 },

    fieldLabel:  { fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
    optionalTxt: { fontSize: 12, fontWeight: '400' },

    codeInput: {
        fontSize: 32,
        letterSpacing: 10,
        textAlign: 'center',
        fontWeight: '700',
        marginTop: 4,
    },

    otpInput: {
        fontSize: 32,
        letterSpacing: 10,
        textAlign: 'center',
        fontWeight: '700',
        marginTop: 4,
    },

    errorTxt: {
        fontSize: 13,
        fontWeight: '600',
        textAlign: 'center',
        marginTop: 12,
        marginBottom: 4,
    },

    switchLink: { alignItems: 'center', marginTop: 12 },
    switchTxt:  { fontSize: 14, fontWeight: '500' },

    successWrap: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 32,
    },
    successIcon: {
        width: 84,
        height: 84,
        borderRadius: 42,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 24,
    },

    footer: {
        padding: 16,
        paddingBottom: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    primaryBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 14,
        paddingVertical: 16,
        gap: 8,
    },
    primaryBtnDisabled: { opacity: 0.7 },
    primaryBtnTxt: { fontSize: 16, fontWeight: '700' },
});
