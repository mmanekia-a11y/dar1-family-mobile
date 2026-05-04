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
    Platform
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { getAuthState } from '../utils/authService';

type RootStackParamList = {
    Idle: undefined;
    Login: undefined;
    SignUp: undefined;
    ResponderDashboard: undefined;
    CommanderDashboard: undefined;
    LoneWorker: undefined;
    Settings: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'Login'>;

export default function LoginScreen({ navigation }: Props) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const passwordRef = useRef<TextInput>(null);
    const { login } = useAuth();
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const handleLogin = useCallback(async () => {
        if (!email.trim()) {
            setError('Please enter your email.');
            return;
        }
        if (!password) {
            setError('Please enter your password.');
            return;
        }

        setIsLoading(true);
        setError('');

        try {
            await login(email.trim(), password);
            const state = await getAuthState();

            let targetRoute: keyof RootStackParamList = 'Idle';
            if (state.role === 'RESPONDER') targetRoute = 'ResponderDashboard';
            else if (state.role === 'FACILITY_WORKER') targetRoute = 'CommanderDashboard';
            else if (state.role === 'LONE_WORKER') targetRoute = 'LoneWorker';

            navigation.reset({
                index: 0,
                routes: [{ name: targetRoute as any }],
            });
        } catch (err: any) {
            setError(err.message || 'Login failed. Check your credentials.');
        } finally {
            setIsLoading(false);
        }
    }, [email, password, login, navigation]);

    const handleCancel = useCallback(() => {
        if (navigation.canGoBack()) {
            navigation.goBack();
        } else {
            navigation.reset({ index: 0, routes: [{ name: 'Idle' as any }] });
        }
    }, [navigation]);

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <StatusBar barStyle={colors.statusBar} />

            {/* <View style={styles.header}>
                <TouchableOpacity onPress={handleCancel} style={styles.cancelButton}>
                    <Icon name="close" size={24} color={colors.textSecondary} />
                </TouchableOpacity>
            </View> */}

            <View style={styles.content}>
                <View style={styles.branding}>
                    <View style={styles.logoContainer}>
                        <View style={styles.shieldIcon}>
                            <Icon name="shield" size={40} color="#fff" />
                        </View>
                    </View>
                    <Text style={styles.title}>MANTLE</Text>
                    <Text style={styles.subtitle}>Unified System Login</Text>
                </View>

                <View style={styles.inputArea}>
                    <Text style={styles.label}>Email Address</Text>
                    <TextInput
                        style={styles.input}
                        placeholder="you@example.com"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="next"
                        value={email}
                        onChangeText={(text) => {
                            setEmail(text);
                            setError('');
                        }}
                        onSubmitEditing={() => passwordRef.current?.focus()}
                    />

                    <Text style={[styles.label, { marginTop: 12 }]}>Password</Text>
                    <TextInput
                        ref={passwordRef}
                        style={styles.input}
                        placeholder="••••••••"
                        placeholderTextColor={colors.textMuted}
                        secureTextEntry
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="done"
                        value={password}
                        onChangeText={(text) => {
                            setPassword(text);
                            setError('');
                        }}
                        onSubmitEditing={handleLogin}
                    />

                    {error ? <Text style={styles.errorText}>{error}</Text> : null}

                    <TouchableOpacity
                        style={[styles.loginButton, isLoading && styles.loginButtonDisabled]}
                        onPress={handleLogin}
                        disabled={isLoading}
                    >
                        {isLoading ? (
                            <ActivityIndicator color="#fff" />
                        ) : (
                            <Text style={styles.loginButtonText}>Sign In</Text>
                        )}
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={styles.signUpLink}
                        onPress={() => navigation.navigate('SignUp' as any)}
                    >
                        <Text style={styles.signUpLinkText}>
                            Don't have an account?{' '}
                            <Text style={styles.signUpLinkAccent}>Sign Up</Text>
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>
        </KeyboardAvoidingView>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        header: {
            paddingTop: 56,
            paddingHorizontal: 20,
            alignItems: 'flex-end',
        },
        cancelButton: {
            padding: 4,
        },
        content: {
            flex: 1,
            justifyContent: 'center',
            paddingHorizontal: 32,
            paddingBottom: 80,
        },
        branding: {
            alignItems: 'center',
            marginBottom: 48,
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
        input: {
            backgroundColor: colors.bgCard,
            color: colors.text,
            borderRadius: 12,
            paddingHorizontal: 20,
            paddingVertical: 16,
            fontSize: 16,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            marginBottom: 4,
        },
        errorText: {
            color: colors.accentRed,
            fontSize: 13,
            marginBottom: 16,
            marginTop: 12,
            textAlign: 'center',
            fontWeight: '600',
        },
        loginButton: {
            backgroundColor: colors.accent,
            borderRadius: 12,
            paddingVertical: 16,
            alignItems: 'center',
            marginTop: 20,
        },
        loginButtonDisabled: {
            opacity: 0.7,
        },
        loginButtonText: {
            color: '#fff',
            fontSize: 16,
            fontWeight: '700',
        },
        signUpLink: {
            alignItems: 'center',
            marginTop: 20,
        },
        signUpLinkText: {
            fontSize: 14,
            color: colors.textMuted,
        },
        signUpLinkAccent: {
            color: colors.accent,
            fontWeight: '600',
        },
    });
}
