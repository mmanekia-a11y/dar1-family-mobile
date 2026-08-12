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
    Linking,
    Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { requestEmailOtp } from '../utils/authService';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:           '#191B21',
    card:         '#1E2028',
    border:       'rgba(255,255,255,0.07)',
    text:         '#FFFFFF',
    textSec:      '#6B7280',
    icon:         'rgba(255,255,255,0.78)',
    primary:      '#4B6FA8',
    primaryFg:    '#FFFFFF',
    HyperLink:     '#FFFFFF',
    input:        'rgba(255,255,255,0.06)',
    inputBorder:  'rgba(255,255,255,0.10)',
    placeholder:  'rgba(255,255,255,0.25)',
    red:          '#EF4444',
    amber:        '#F59E0B',
} as const;

const LIGHT = {
    bg:           '#f7f7f7',
    card:         '#ffffff',
    border:       'rgba(0,0,0,0.08)',
    text:         '#0F172A',
    textSec:      '#6B7280',
    icon:         'rgba(0,0,0,0.65)',
    primary:      '#1C3461',
    primaryFg:    '#FFFFFF',
    HyperLink:     '#1C3461',
    input:        '#ffffff',
    inputBorder:  'rgba(0,0,0,0.12)',
    placeholder:  'rgba(0,0,0,0.28)',
    red:          '#DC2626',
    amber:        '#B45309',
} as const;

type Palette = Record<keyof typeof DARK, string>;

type RootStackParamList = {
    Idle: undefined;
    Login: undefined;
    SignUp: undefined;
    ResponderDashboard: undefined;
    Onboarding: undefined;
    Settings: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

type SignInMode = 'password' | 'otp-request' | 'otp-verify';

export default function LoginScreen({ navigation }: Props) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [otp, setOtp] = useState('');
    const [signInMode, setSignInMode] = useState<SignInMode>('otp-request');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [subscriptionExpiredMsg, setSubscriptionExpiredMsg] = useState('');
    const passwordRef = useRef<TextInput>(null);
    const otpRef = useRef<TextInput>(null);
    const { login, loginEmailOtp } = useAuth();
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const styles = useMemo(() => makeStyles(T), [T]);

    const handleLogin = useCallback(async () => {
        if (!email.trim()) { setError('Please enter your email.'); return; }
        if (!password) { setError('Please enter your password.'); return; }
        setIsLoading(true);
        setError('');
        try {
            await login(email.trim(), password);
            navigation.reset({ index: 0, routes: [{ name: 'Home' as any }] });
        } catch (err: any) {
            const msg: string = err?.message ?? '';
            if (err?.status === 403 && (msg.toLowerCase().includes('trial') || msg.toLowerCase().includes('subscription'))) {
                setSubscriptionExpiredMsg(msg);
            } else {
                setError(msg || 'Login failed. Check your credentials.');
            }
        } finally {
            setIsLoading(false);
        }
    }, [email, password, login, navigation]);

    const handleSendEmailOtp = useCallback(async () => {
        if (!email.trim()) { setError('Please enter your email.'); return; }
        setIsLoading(true);
        setError('');
        try {
            await requestEmailOtp(email.trim());
            setSignInMode('otp-verify');
            setTimeout(() => otpRef.current?.focus(), 100);
        } catch (err: any) {
            setError(err?.message || 'Failed to send code. Try again.');
        } finally {
            setIsLoading(false);
        }
    }, [email]);

    const handleVerifyEmailOtp = useCallback(async () => {
        if (otp.trim().length < 4) { setError('Please enter the code we sent you.'); return; }
        setIsLoading(true);
        setError('');
        try {
            await loginEmailOtp(email.trim(), otp.trim());
            navigation.reset({ index: 0, routes: [{ name: 'Home' as any }] });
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
    }, [email, otp, loginEmailOtp, navigation]);

    const handlePrimary = useCallback(() => {
        if (signInMode === 'password') handleLogin();
        else if (signInMode === 'otp-request') handleSendEmailOtp();
        else handleVerifyEmailOtp();
    }, [signInMode, handleLogin, handleSendEmailOtp, handleVerifyEmailOtp]);

    const primaryLabel = signInMode === 'password' ? 'Sign In'
        : signInMode === 'otp-request' ? 'Send Code'
        : 'Verify';

    return (
        <SafeAreaView style={[staticStyles.container, { backgroundColor: T.bg }]} edges={['top', 'bottom']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                <ScrollView
                    contentContainerStyle={staticStyles.scroll}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled">

                    {/* ── Wordmark ── */}
                    <View style={staticStyles.logoRow}>
                        <View style={[staticStyles.logoMark, { backgroundColor: T.primary }]}>
                            <Icon name="shield" size={20} color={T.primaryFg} />
                        </View>
                        <Text style={[staticStyles.wordmark, { color: T.text }]}>dar1</Text>
                    </View>

                    {/* ── Heading ── */}
                    <Text style={[staticStyles.kicker, { color: T.primary }]}>SIGN IN</Text>
                    <Text style={[staticStyles.title, { color: T.text }]}>Welcome back</Text>
                    <Text style={[staticStyles.subtitle, { color: T.textSec }]}>
                        Family Safety Platform
                    </Text>

                    {/* ── Fields ── */}
                    {signInMode !== 'otp-verify' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Email address</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="you@example.com"
                                placeholderTextColor={T.placeholder}
                                keyboardType="email-address"
                                autoCapitalize="none"
                                autoCorrect={false}
                                returnKeyType={signInMode === 'password' ? 'next' : 'done'}
                                value={email}
                                onChangeText={t => { setEmail(t); setError(''); }}
                                onSubmitEditing={() => signInMode === 'password' ? passwordRef.current?.focus() : handleSendEmailOtp()}
                            />
                        </>
                    )}

                    {signInMode === 'password' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>Password</Text>
                            <TextInput
                                ref={passwordRef}
                                style={styles.input}
                                placeholder="••••••••"
                                placeholderTextColor={T.placeholder}
                                secureTextEntry
                                autoCapitalize="none"
                                autoCorrect={false}
                                returnKeyType="done"
                                value={password}
                                onChangeText={t => { setPassword(t); setError(''); }}
                                onSubmitEditing={handleLogin}
                            />
                        </>
                    )}

                    {signInMode === 'otp-verify' && (
                        <>
                            <Text style={[staticStyles.fieldLabel, { color: T.textSec }]}>
                                Code sent to {email.trim()}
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
                                onSubmitEditing={handleVerifyEmailOtp}
                            />
                        </>
                    )}

                    {error ? (
                        <Text style={[staticStyles.errorTxt, { color: T.red }]}>{error}</Text>
                    ) : null}

                    <TouchableOpacity
                        style={staticStyles.otpToggle}
                        onPress={() => {
                            setError('');
                            if (signInMode === 'password') { setSignInMode('otp-request'); }
                            else { setSignInMode('password'); setOtp(''); }
                        }}
                        activeOpacity={0.7}>
                        <Text style={[staticStyles.linkTxt, { color: T.primary }]}>
                            {signInMode === 'password' ? 'Email me a one-time code instead' : 'Use password instead'}
                        </Text>
                    </TouchableOpacity>

                    {subscriptionExpiredMsg ? (
                        <View style={[staticStyles.upgradeBox, {
                            backgroundColor: T.amber + '18',
                            borderColor: T.amber + '44',
                        }]}>
                            <Icon name="lock-clock" size={18} color={T.amber} />
                            <Text style={[staticStyles.upgradeTxt, { color: T.amber }]}>
                                {subscriptionExpiredMsg}
                            </Text>
                            <TouchableOpacity
                                style={[staticStyles.upgradeBtn, { backgroundColor: T.amber }]}
                                onPress={() => navigation.navigate('InviteAccept' as any)}>
                                <Text style={staticStyles.upgradeBtnTxt}>Use Upgrade Code</Text>
                            </TouchableOpacity>
                        </View>
                    ) : null}

                    {/* ── Alternate links ── */}
                    <View style={staticStyles.linksSection}>
                        <TouchableOpacity
                            style={staticStyles.linkRow}
                            onPress={() => navigation.navigate('PhoneAuth' as any)}
                            activeOpacity={0.7}>
                            <Icon name="phone" size={16} color={T.primary} />
                            <Text style={[staticStyles.linkTxt, { color: T.primary }]}>
                                Sign in with phone number
                            </Text>
                        </TouchableOpacity>

                        <View style={staticStyles.linkRow}>
                            <Icon name="card-membership" size={16} color={T.textSec} />
                            <Text style={[staticStyles.linkTxt, { color: T.textSec }]}>
                                Have an invite code?
                            </Text>
                            <TouchableOpacity onPress={() => navigation.navigate('InviteAccept' as any)}>
                            <Text style={[staticStyles.linkTxt, { fontWeight: '600', color: T.HyperLink }]} >
                               Sign Up
                            </Text>
                            </TouchableOpacity>
                        </View>

                        <TouchableOpacity
                            style={staticStyles.linkRow}
                            onPress={() => Alert.alert('Please contact admin of your circle to request an invitation code.')}
                            activeOpacity={0.7}>
                            <Icon name="open-in-new" size={16} color={T.textSec} />
                            <Text style={[staticStyles.linkTxt, { color: T.textSec }]}>
                                Request Invitation Code
                            </Text>
                        </TouchableOpacity>
                    </View>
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
                            <Text style={[staticStyles.primaryBtnTxt, { color: T.primaryFg }]}>{primaryLabel}</Text>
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
    scroll: { paddingHorizontal: 24, paddingTop: 32, paddingBottom: 24 },

    logoRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        marginBottom: 44,
    },
    logoMark: {
        width: 38,
        height: 38,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    wordmark: {
        fontSize: 20,
        fontWeight: '800',
        letterSpacing: 3,
    },

    kicker:   { fontSize: 11, fontWeight: '800', letterSpacing: 1.5, marginBottom: 8 },
    title:    { fontSize: 26, fontWeight: '800', marginBottom: 6, lineHeight: 32 },
    subtitle: { fontSize: 14, lineHeight: 22, marginBottom: 32 },

    fieldLabel: { fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 8 },

    otpInput: {
        fontSize: 32,
        letterSpacing: 10,
        textAlign: 'center',
        fontWeight: '700',
    },
    otpToggle: { alignItems: 'center', marginTop: 16 },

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

    linksSection: { marginTop: 36, gap: 18 },
    linkRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        justifyContent: 'center'
    },
    linkTxt: { fontSize: 14, fontWeight: '500' },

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
