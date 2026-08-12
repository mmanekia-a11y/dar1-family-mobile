import React, { useState, useCallback, useRef, useMemo } from 'react';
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
import { requestPhoneOtp } from '../../utils/authService';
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
    primary:      '#4B6FA8',
    primaryFg:    '#FFFFFF',
    primarySoft:  'rgba(75,111,168,0.12)',
    green:        '#22C55E',
    greenSoft:    'rgba(34,197,94,0.12)',
    input:        'rgba(255,255,255,0.06)',
    inputBorder:  'rgba(255,255,255,0.10)',
    placeholder:  'rgba(255,255,255,0.25)',
    dotTrack:     'rgba(255,255,255,0.12)',
    red:          '#EF4444',
    amber:        '#F59E0B',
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
    primary:      '#1C3461',
    primaryFg:    '#FFFFFF',
    primarySoft:  '#EBF0F8',
    green:        '#22C55E',
    greenSoft:    '#F0FDF4',
    input:        '#ffffff',
    inputBorder:  'rgba(0,0,0,0.12)',
    placeholder:  'rgba(0,0,0,0.28)',
    dotTrack:     'rgba(0,0,0,0.10)',
    red:          '#DC2626',
    amber:        '#B45309',
} as const;

type Palette = Record<keyof typeof DARK, string>;

const STEP_META = {
    phone: { kicker: 'SIGN IN', title: 'Enter your number', subtitle: 'We\'ll send a one-time code to verify your identity.' },
    otp:   { kicker: 'VERIFICATION', title: 'Enter the code', subtitle: '' },
} as const;

type Step = 'phone' | 'otp';
const STEPS: Step[] = ['phone', 'otp'];

type Props = NativeStackScreenProps<RootStackParamList, 'PhoneAuth'>;

export default function PhoneAuthScreen({ navigation }: Props) {
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const styles = useMemo(() => makeStyles(T), [T]);
    const { loginPhone } = useAuth();

    const [step, setStep] = useState<Step>('phone');
    const [phoneNumber, setPhoneNumber] = useState(formatPhoneNumber(''));
    const [otp, setOtp] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [subscriptionExpiredMsg, setSubscriptionExpiredMsg] = useState('');
    const [notRegistered, setNotRegistered] = useState(false);
    const otpRef = useRef<TextInput>(null);

    const stepIndex = STEPS.indexOf(step);
    const meta = STEP_META[step];

    const handleRequestOtp = useCallback(async () => {
        const cleaned = toE164(phoneNumber);
        if (!cleaned) { setError('Please enter a complete 10-digit phone number.'); return; }
        setIsLoading(true);
        setError('');
        try {
            await requestPhoneOtp(cleaned);
            setStep('otp');
            setTimeout(() => otpRef.current?.focus(), 100);
        } catch (err: any) {
            setError(err.message || 'Failed to send code. Try again.');
        } finally {
            setIsLoading(false);
        }
    }, [phoneNumber]);

    const handleVerifyOtp = useCallback(async () => {
        if (otp.length < 4) { setError('Please enter the code we sent you.'); return; }
        setIsLoading(true);
        setError('');
        try {
            const { isNewUser } = await loginPhone(toE164(phoneNumber), otp);
            if (isNewUser) {
                setNotRegistered(true);
            } else {
                navigation.reset({ index: 0, routes: [{ name: 'Home' as any }] });
            }
        } catch (err: any) {
            const msg: string = err?.message ?? '';
            if (err?.status === 403 && (msg.toLowerCase().includes('trial') || msg.toLowerCase().includes('subscription'))) {
                setSubscriptionExpiredMsg(msg);
            } else {
                setError(msg || 'Verification failed. Check the code and try again.');
            }
        } finally {
            setIsLoading(false);
        }
    }, [otp, phoneNumber, loginPhone, navigation]);

    const handleBack = useCallback(() => {
        if (step === 'otp') { setStep('phone'); setOtp(''); setError(''); setNotRegistered(false); }
        else if (navigation.canGoBack()) { navigation.goBack(); }
        else { navigation.navigate('Login'); }
    }, [step, navigation]);

    const handlePrimary = useCallback(() => {
        if (step === 'phone') handleRequestOtp();
        else handleVerifyOtp();
    }, [step, handleRequestOtp, handleVerifyOtp]);

    const primaryLabel = step === 'phone' ? 'Send Code' : 'Sign In';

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
                    {STEPS.map((_, i) => (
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
                    <Text style={[staticStyles.kicker, { color: T.primary }]}>{meta.kicker}</Text>
                    <Text style={[staticStyles.title, { color: T.text }]}>{meta.title}</Text>
                    {meta.subtitle ? (
                        <Text style={[staticStyles.subtitle, { color: T.textSec }]}>{meta.subtitle}</Text>
                    ) : null}

                    {/* ── Phone step ── */}
                    {step === 'phone' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Phone number</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="+1 512 000 0000"
                                placeholderTextColor={T.placeholder}
                                keyboardType="phone-pad"
                                autoCapitalize="none"
                                autoCorrect={false}
                                returnKeyType="done"
                                value={phoneNumber}
                                onChangeText={t => { setPhoneNumber(p => formatPhoneNumber(t, p)); setError(''); }}
                                onSubmitEditing={handleRequestOtp}
                            />
                            {error ? <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text> : null}

                            <TouchableOpacity
                                style={staticStyles.switchLink}
                                onPress={() => navigation.navigate('Login')}
                                activeOpacity={0.7}>
                                <Text style={[staticStyles.switchTxt, { color: T.textSec }]}>
                                    Use email instead
                                </Text>
                            </TouchableOpacity>
                        </>
                    )}

                    {/* ── OTP step ── */}
                    {step === 'otp' && (
                        <>
                            <Text style={[staticStyles.hint, { color: T.textSec }]}>
                                Sent to {phoneNumber}
                            </Text>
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

                            {subscriptionExpiredMsg ? (
                                <View style={[staticStyles.upgradeBox, {
                                    backgroundColor: T.amber + '18',
                                    borderColor: T.amber + '44',
                                }]}>
                                    <Text style={[staticStyles.upgradeTxt, { color: T.amber }]}>
                                        {subscriptionExpiredMsg}
                                    </Text>
                                    <TouchableOpacity
                                        style={[staticStyles.upgradeBtn, { backgroundColor: T.amber }]}
                                        onPress={() => navigation.navigate('InviteAccept')}>
                                        <Text style={staticStyles.upgradeBtnTxt}>Use Upgrade Code</Text>
                                    </TouchableOpacity>
                                </View>
                            ) : notRegistered ? (
                                <View style={[staticStyles.upgradeBox, {
                                    backgroundColor: T.primarySoft,
                                    borderColor: T.borderStrong,
                                }]}>
                                    <Text style={[staticStyles.upgradeTxt, { color: T.text }]}>
                                        This number isn't registered yet. You'll need an invite code to sign up.
                                    </Text>
                                    <TouchableOpacity
                                        style={[staticStyles.upgradeBtn, { backgroundColor: T.primary }]}
                                        onPress={() => navigation.navigate('InviteAccept', { phoneNumber: toE164(phoneNumber) })}>
                                        <Text style={staticStyles.upgradeBtnTxt}>Sign Up With Invite Code</Text>
                                    </TouchableOpacity>
                                </View>
                            ) : error ? (
                                <View>
                                    <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text>
                                    {(error.includes('invite') || error.includes('registered')) && (
                                        <TouchableOpacity
                                            style={staticStyles.switchLink}
                                            onPress={() => navigation.navigate('InviteAccept')}>
                                            <Text style={[staticStyles.switchTxt, { color: T.primary }]}>
                                                Sign up with an invite code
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

    hint: { fontSize: 14, marginBottom: 16, marginTop: 4 },

    fieldLabel:  { fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },
    optionalTxt: { fontSize: 12, fontWeight: '400' },

    otpInput: {
        fontSize: 32,
        letterSpacing: 10,
        textAlign: 'center',
        fontWeight: '700',
    },

    errorTxt: {
        fontSize: 13,
        fontWeight: '600',
        textAlign: 'center',
        marginTop: 12,
        marginBottom: 4,
    },

    upgradeBox: {
        borderWidth: 1,
        borderRadius: 14,
        padding: 16,
        gap: 8,
        alignItems: 'center',
        marginTop: 16,
    },
    upgradeTxt: { fontSize: 13, fontWeight: '600', textAlign: 'center', lineHeight: 18 },
    upgradeBtn: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 10, marginTop: 4 },
    upgradeBtnTxt: { color: '#fff', fontSize: 14, fontWeight: '700' },

    switchLink: { alignItems: 'center', marginTop: 20 },
    switchTxt:  { fontSize: 14, fontWeight: '500' },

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
