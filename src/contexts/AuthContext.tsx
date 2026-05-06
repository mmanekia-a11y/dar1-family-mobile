import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';

import type { AuthState, ResponderStatus } from '../types';
import {
    getAuthState as loadAuthState,
    loginResponder,
    logoutResponder,
    updateResponderStatus,
    registerDevice,
} from '../utils/authService';
import { setSessionExpiredHandler, getAccessToken, setTokens } from '../utils/apiClient';
import { logLogin, setUserId, setUserRole } from '../utils/analytics';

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
                if (stored.isAuthenticated) {
                    // Restore the authenticated flag in apiClient so that API calls
                    // are not blocked after a cold start with a valid stored session.
                    const token = await getAccessToken();
                    if (token) {
                        await setTokens(token);
                    }
                    // Best-effort — must be outside the try/catch so a Firebase
                    // init delay never aborts the auth state load.
                    setUserId(stored.responderProfile?.id ?? null);
                    setUserRole(stored.role);
                }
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
            // App.tsx watches isAuthenticated and resets the stack to Login
        });
    }, []);

    const login = useCallback(async (email: string, password: string) => {
        const newState = await loginResponder(email, password);
        setAuthState(newState);
        setUserId(newState.responderProfile?.id ?? null);
        setUserRole(newState.role);
        logLogin(newState.role);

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
        setUserId(null);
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
