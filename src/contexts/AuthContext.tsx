import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { Alert } from 'react-native';
import type { AuthState, ResponderStatus } from '../types';
import {
    getAuthState as loadAuthState,
    loginResponder,
    logoutResponder,
    updateResponderStatus,
    registerDevice,
} from '../utils/authService';
import { setSessionExpiredHandler } from '../utils/apiClient';

interface AuthContextType {
    authState: AuthState;
    isLoading: boolean;
    login: (email: string, password: string) => Promise<void>;
    logout: () => Promise<void>;
    updateStatus: (status: ResponderStatus) => Promise<void>;
    setRole: (role: any) => void;
}

const defaultAuthState: AuthState = {
    isAuthenticated: false,
    role: 'INITIATOR',
};

const AuthContext = createContext<AuthContextType>({
    authState: defaultAuthState,
    isLoading: true,
    login: async () => { },
    logout: async () => { },
    updateStatus: async () => { },
    setRole: () => { },
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [authState, setAuthState] = useState<AuthState>(defaultAuthState);
    const [isLoading, setIsLoading] = useState(true);

    // Check for existing session on mount
    useEffect(() => {
        (async () => {
            try {
                const stored = await loadAuthState();
                setAuthState(stored);
            } catch (error) {
                console.error('Error loading auth state:', error);
            } finally {
                setIsLoading(false);
            }
        })();
    }, []);

    // Register a global handler so apiClient can force logout when the token
    // is invalid and the refresh attempt also fails.
    useEffect(() => {
        setSessionExpiredHandler(async () => {
            await logoutResponder();
            setAuthState(defaultAuthState);
            Alert.alert(
                'Session Expired',
                'Your session has expired. Please sign in again.',
                [{ text: 'OK' }]
            );
        });
    }, []);

    const login = useCallback(async (email: string, password: string) => {
        const newState = await loginResponder(email, password);
        setAuthState(newState);

        // Request notification permission and register device token (lazy import
        // so a missing native build doesn't crash the app on startup)
        try {
            const { default: messaging } = await import('@react-native-firebase/messaging');
            const authStatus = await messaging().requestPermission();
            const granted =
                authStatus === messaging.AuthorizationStatus.AUTHORIZED ||
                authStatus === messaging.AuthorizationStatus.PROVISIONAL;
            if (granted) {
                const token = await messaging().getToken();
                await registerDevice(token);
            }
        } catch {
            // Non-fatal — push registration is best-effort
        }
    }, []);

    const logout = useCallback(async () => {
        await logoutResponder();
        setAuthState(defaultAuthState);
    }, []);

    const updateStatus = useCallback(async (status: ResponderStatus) => {
        await updateResponderStatus(status);
        setAuthState(prev => ({
            ...prev,
            responderProfile: prev.responderProfile
                ? { ...prev.responderProfile, status }
                : undefined,
        }));
    }, []);

    const setRole = useCallback((role: any) => {
        setAuthState(prev => ({ ...prev, role }));
    }, []);

    return (
        <AuthContext.Provider value={{ authState, isLoading, login, logout, updateStatus, setRole }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth(): AuthContextType {
    return useContext(AuthContext);
}

export default AuthContext;
