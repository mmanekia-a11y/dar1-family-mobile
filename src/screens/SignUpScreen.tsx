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
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { signUpResponder } from '../utils/authService';
import { logSignUp } from '../utils/analytics';

type Props = NativeStackScreenProps<RootStackParamList, 'SignUp'>;

export default function SignUpScreen({ navigation }: Props) {
    const [inviteCode, setInviteCode] = useState('');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState(false);

    const nameRef = useRef<TextInput>(null);
    const emailRef = useRef<TextInput>(null);
    const passwordRef = useRef<TextInput>(null);
    const confirmPasswordRef = useRef<TextInput>(null);

    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const handleSignUp = useCallback(async () => {
        setError('');

        if (!inviteCode.trim()) {
            setError('Please enter your invitation code.');
            return;
        }
        if (!name.trim()) {
            setError('Please enter your full name.');
            return;
        }
        if (!email.trim()) {
            setError('Please enter your email address.');
            return;
        }
        if (!password) {
            setError('Please enter a password.');
            return;
        }
        if (password.length < 8) {
            setError('Password must be at least 8 characters.');
            return;
        }
        if (password !== confirmPassword) {
            setError('Passwords do not match.');
            return;
        }

        setIsLoading(true);
        try {
            await signUpResponder(inviteCode.trim(), name.trim(), email.trim(), password);
            logSignUp('RESPONDER');
            setSuccess(true);
        } catch (err: any) {
            setError(err.message || 'Sign up failed. Please try again.');
        } finally {
            setIsLoading(false);
        }
    }, [inviteCode, name, email, password, confirmPassword]);

    const handleGoToLogin = useCallback(() => {
        navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
    }, [navigation]);

    if (success) {
        return (
            <View style={styles.container}>
                <StatusBar barStyle={colors.statusBar} />
                <View style={styles.successContainer}>
                    <View style={styles.successIcon}>
                        <Icon name="check-circle" size={48} color={colors.accentGreen} />
                    </View>
                    <Text style={styles.successTitle}>Account Created</Text>
                    <Text style={styles.successSubtitle}>
                        Your account has been created successfully. Sign in to get started.
                    </Text>
                    <TouchableOpacity style={styles.loginButton} onPress={handleGoToLogin}>
                        <Text style={styles.loginButtonText}>Sign In</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <StatusBar barStyle={colors.statusBar} />

            <ScrollView
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
            >
                <View style={styles.branding}>
                    <View style={styles.logoContainer}>
                        <View style={styles.shieldIcon}>
                            <Icon name="shield" size={40} color="#fff" />
                        </View>
                    </View>
                    <Text style={styles.title}>MANTLE</Text>
                    <Text style={styles.subtitle}>Create Your Account</Text>
                </View>

                <View style={styles.inputArea}>
                    {/* Invite Code */}
                    <Text style={styles.label}>Invitation Code</Text>
                    <View style={styles.inputWrapper}>
                        <Icon name="confirmation-number" size={18} color={colors.textMuted} style={styles.inputIcon} />
                        <TextInput
                            style={styles.input}
                            placeholder="Enter your invite code"
                            placeholderTextColor={colors.textMuted}
                            autoCapitalize="characters"
                            autoCorrect={false}
                            returnKeyType="next"
                            value={inviteCode}
                            onChangeText={(t) => { setInviteCode(t); setError(''); }}
                            onSubmitEditing={() => nameRef.current?.focus()}
                        />
                    </View>

                    {/* Full Name */}
                    <Text style={[styles.label, styles.labelSpacing]}>Full Name</Text>
                    <View style={styles.inputWrapper}>
                        <Icon name="person" size={18} color={colors.textMuted} style={styles.inputIcon} />
                        <TextInput
                            ref={nameRef}
                            style={styles.input}
                            placeholder="Jane Smith"
                            placeholderTextColor={colors.textMuted}
                            autoCapitalize="words"
                            autoCorrect={false}
                            returnKeyType="next"
                            value={name}
                            onChangeText={(t) => { setName(t); setError(''); }}
                            onSubmitEditing={() => emailRef.current?.focus()}
                        />
                    </View>

                    {/* Email */}
                    <Text style={[styles.label, styles.labelSpacing]}>Email Address</Text>
                    <View style={styles.inputWrapper}>
                        <Icon name="email" size={18} color={colors.textMuted} style={styles.inputIcon} />
                        <TextInput
                            ref={emailRef}
                            style={styles.input}
                            placeholder="you@example.com"
                            placeholderTextColor={colors.textMuted}
                            keyboardType="email-address"
                            autoCapitalize="none"
                            autoCorrect={false}
                            returnKeyType="next"
                            value={email}
                            onChangeText={(t) => { setEmail(t); setError(''); }}
                            onSubmitEditing={() => passwordRef.current?.focus()}
                        />
                    </View>

                    {/* Password */}
                    <Text style={[styles.label, styles.labelSpacing]}>Password</Text>
                    <View style={styles.inputWrapper}>
                        <Icon name="lock" size={18} color={colors.textMuted} style={styles.inputIcon} />
                        <TextInput
                            ref={passwordRef}
                            style={styles.input}
                            placeholder="••••••••"
                            placeholderTextColor={colors.textMuted}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            returnKeyType="next"
                            value={password}
                            onChangeText={(t) => { setPassword(t); setError(''); }}
                            onSubmitEditing={() => confirmPasswordRef.current?.focus()}
                        />
                    </View>

                    {/* Confirm Password */}
                    <Text style={[styles.label, styles.labelSpacing]}>Confirm Password</Text>
                    <View style={styles.inputWrapper}>
                        <Icon name="lock-outline" size={18} color={colors.textMuted} style={styles.inputIcon} />
                        <TextInput
                            ref={confirmPasswordRef}
                            style={styles.input}
                            placeholder="••••••••"
                            placeholderTextColor={colors.textMuted}
                            secureTextEntry
                            autoCapitalize="none"
                            autoCorrect={false}
                            returnKeyType="done"
                            value={confirmPassword}
                            onChangeText={(t) => { setConfirmPassword(t); setError(''); }}
                            onSubmitEditing={handleSignUp}
                        />
                    </View>

                    {error ? <Text style={styles.errorText}>{error}</Text> : null}

                    <TouchableOpacity
                        style={[styles.signUpButton, isLoading && styles.buttonDisabled]}
                        onPress={handleSignUp}
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <ActivityIndicator color="#fff" />
                        ) : (
                            <Text style={styles.signUpButtonText}>Create Account</Text>
                        )}
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.backToLogin} onPress={handleGoToLogin}>
                        <Text style={styles.backToLoginText}>
                            Already have an account?{' '}
                            <Text style={styles.backToLoginLink}>Sign In</Text>
                        </Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        scrollContent: {
            flexGrow: 1,
            justifyContent: 'center',
            paddingHorizontal: 32,
            paddingVertical: 60,
        },
        branding: {
            alignItems: 'center',
            marginBottom: 40,
        },
        logoContainer: {
            marginBottom: 16,
        },
        shieldIcon: {
            width: 72,
            height: 72,
            borderRadius: 20,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: colors.accent,
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.4,
            shadowRadius: 16,
            elevation: 10,
        },
        title: {
            fontSize: 24,
            fontWeight: '800',
            color: colors.text,
            letterSpacing: 4,
        },
        subtitle: {
            fontSize: 14,
            color: colors.textMuted,
            marginTop: 4,
        },
        inputArea: {
            width: '100%',
        },
        label: {
            fontSize: 12,
            fontWeight: '600',
            color: colors.textSecondary,
            textTransform: 'uppercase',
            letterSpacing: 0.8,
            marginBottom: 8,
        },
        labelSpacing: {
            marginTop: 16,
        },
        inputWrapper: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        inputIcon: {
            marginLeft: 16,
            marginRight: 4,
        },
        input: {
            flex: 1,
            color: colors.text,
            paddingHorizontal: 12,
            paddingVertical: 16,
            fontSize: 16,
        },
        errorText: {
            color: colors.accentRed,
            fontSize: 13,
            marginTop: 14,
            marginBottom: 4,
            textAlign: 'center',
            fontWeight: '600',
        },
        signUpButton: {
            backgroundColor: colors.accent,
            borderRadius: 12,
            paddingVertical: 16,
            alignItems: 'center',
            marginTop: 24,
        },
        buttonDisabled: {
            opacity: 0.7,
        },
        signUpButtonText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: '700',
        },
        backToLogin: {
            alignItems: 'center',
            marginTop: 24,
        },
        backToLoginText: {
            fontSize: 14,
            color: colors.textMuted,
        },
        backToLoginLink: {
            color: colors.accent,
            fontWeight: '600',
        },
        // Success state
        successContainer: {
            flex: 1,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 40,
        },
        successIcon: {
            marginBottom: 20,
        },
        successTitle: {
            fontSize: 22,
            fontWeight: '800',
            color: colors.text,
            marginBottom: 12,
        },
        successSubtitle: {
            fontSize: 15,
            color: colors.textMuted,
            textAlign: 'center',
            lineHeight: 22,
            marginBottom: 32,
        },
        loginButton: {
            backgroundColor: colors.accent,
            borderRadius: 12,
            paddingVertical: 16,
            paddingHorizontal: 40,
            alignItems: 'center',
        },
        loginButtonText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: '700',
        },
    });
}
