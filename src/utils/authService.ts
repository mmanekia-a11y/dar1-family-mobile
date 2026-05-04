import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { AuthState, ResponderProfile, ResponderStatus } from '../types';
import { api, getIsOnline, setTokens } from './apiClient';
import { logger } from './logger';

const API_BASE_URL = 'https://mantle-backend.onrender.com/api/v1';

const STORAGE_KEYS = {
    AUTH_STATE: '@mantle_auth_state',
    RESPONDER_PROFILE: '@mantle_responder_profile',
};

/**
 * Register this device's push token with the backend.
 * Call after login. Pass the FCM (Android) or APNs (iOS) token once available.
 * If no push token is available yet, pass null — the call is skipped.
 */

export async function registerDevice(pushToken: string | null): Promise<void> {
    if (!pushToken) return;
    try {
        await api.put('/users/me/device', {
            push_token: pushToken,
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            device_model: Platform.OS === 'ios' ? 'iOS Device' : 'Android Device',
        });
        logger.info('Device registered for push notifications');
    } catch (error) {
        logger.error('Failed to register device:', error);
    }
}

/**
 * Sign up with an invite code, name, email, and password.
 * The server validates the invite code and creates the account.
 */
export async function signUpResponder(
    inviteCode: string,
    name: string,
    email: string,
    password: string,
): Promise<void> {
    const response = await fetch(`${API_BASE_URL}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ invite_code: inviteCode, name, email, password }),
    });

    const contentType = response.headers.get('content-type');
    let data: any = {};

    try {
        if (contentType && contentType.includes('application/json')) {
            data = await response.json();
        } else {
            const text = await response.text();
            data = { detail: text || `Registration failed (${response.status})` };
        }
    } catch (e) {
        data = { detail: `Registration failed (${response.status})` };
    }

    if (!response.ok) {
        throw new Error(data.detail || data.message || `Registration failed (${response.status})`);
    }
}

/**
 * Log in with email + password. Stores the JWT token and user profile.
 */
export async function loginResponder(email: string, password: string): Promise<AuthState> {
    const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
    });

    const contentType = response.headers.get('content-type');
    let data: any = {};
    
    try {
        if (contentType && contentType.includes('application/json')) {
            data = await response.json();
        } else {
            const text = await response.text();
            data = { detail: text || `Login failed (${response.status})` };
        }
    } catch (e) {
        data = { detail: `Login failed (${response.status})` };
    }

    if (!response.ok) {
        throw new Error(data.detail || data.message || `Login failed (${response.status})`);
    }

    // Backend returns: { access_token, token_type, user: UserOut }
    const { access_token, user } = data;

    if (!access_token) {
        throw new Error('No token received from server.');
    }

    // Store JWT so future apiRequest calls are authenticated
    await setTokens(access_token);

    // Map backend roles array → mobile role enum
    // super_admin, org_admin, admin, commander, supervisor → FACILITY_WORKER
    // responder → RESPONDER
    // worker → LONE_WORKER (default)
    const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
    let mobileRole: AuthState['role'] = 'LONE_WORKER';
    if (roles.includes('responder')) mobileRole = 'RESPONDER';
    else if (roles.some((r: string) => ['super_admin', 'org_admin', 'admin', 'commander', 'supervisor'].includes(r))) mobileRole = 'FACILITY_WORKER';

    const profile: any = {
        ...(user || {}),
        role: mobileRole,
        status: 'AVAILABLE',
    };

    const authState: AuthState = {
        isAuthenticated: true,
        role: mobileRole,
        responderProfile: profile,
    };

    await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
    await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));
    logger.info(`Logged in as ${mobileRole}:`, profile.name || email);

    return authState;
}

/**
 * Log out — clear local storage.
 */
export async function logoutResponder(): Promise<void> {
    await AsyncStorage.removeItem(STORAGE_KEYS.AUTH_STATE);
    await AsyncStorage.removeItem(STORAGE_KEYS.RESPONDER_PROFILE);
}

/**
 * Read the current auth state from storage.
 * Returns unauthenticated user state if nothing is stored.
 */
export async function getAuthState(): Promise<AuthState> {
    try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_STATE);
        if (data) {
            return JSON.parse(data) as AuthState;
        }
    } catch (error) {
        logger.error('Error reading auth state:', error);
    }

    return {
        isAuthenticated: false,
        role: 'INITIATOR',
    };
}

/**
 * Get the stored responder profile (or null if not logged in).
 */
export async function getResponderProfile(): Promise<ResponderProfile | null> {
    try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.RESPONDER_PROFILE);
        if (data) {
            return JSON.parse(data) as ResponderProfile;
        }
    } catch (error) {
        logger.error('Error reading responder profile:', error);
    }
    return null;
}

/**
 * Update the responder's availability status.
 * Syncs to backend when online, always updates local cache.
 */
export async function updateResponderStatus(status: ResponderStatus): Promise<void> {
    try {
        // Sync to backend
        if (getIsOnline()) {
            api.patch('/users/me', { status }).catch(() => { });
        }

        // Always update local
        const profileData = await AsyncStorage.getItem(STORAGE_KEYS.RESPONDER_PROFILE);
        if (profileData) {
            const profile = JSON.parse(profileData) as ResponderProfile;
            profile.status = status;
            await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));

            const authData = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_STATE);
            if (authData) {
                const authState = JSON.parse(authData) as AuthState;
                if (authState.responderProfile) {
                    authState.responderProfile.status = status;
                }
                await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
            }
        }
    } catch (error) {
        logger.error('Error updating responder status:', error);
    }
}
