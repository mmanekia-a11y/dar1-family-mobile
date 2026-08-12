import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import type { AuthState, OrgMembership, ResponderProfile, ResponderStatus } from '../types';
import { api, getIsOnline, setTokens, setLoginInProgress, getRefreshToken, clearTokens, API_BASE_URL } from './apiClient';
import { logger } from './logger';

const STORAGE_KEYS = {
    AUTH_STATE: '@mantle_auth_state',
    RESPONDER_PROFILE: '@mantle_responder_profile',
};

const MOBILE_ALLOWED_ROLES = ['org_admin', 'worker', 'lone_worker', 'responder', 'caregiver', 'guardian'];

/**
 * Map backend role strings → mobile UserRole enum.
 * Throws a 403 error if the user holds no mobile-allowed role.
 * responder/caregiver/guardian → RESPONDER
 * worker/lone_worker → LONE_WORKER
 */
export function mapRolesToMobileRole(roles: string[]): AuthState['role'] {
    console.log(roles);
    if (!roles.some(r => MOBILE_ALLOWED_ROLES.includes(r))) {
        const err: any = new Error('This app is for workers and responders only. Please use the web dashboard.');
        err.status = 403;
        throw err;
    }
    if (roles.some(r => ['responder', 'caregiver', 'guardian'].includes(r))) return 'RESPONDER';
    return 'LONE_WORKER';
}

/**
 * Register this device's push token with the backend.
 * Call after login. Pass the FCM (Android) or APNs (iOS) token once available.
 * If no push token is available yet, pass null — the call is skipped.
 */

export async function registerDevice(pushToken: string | null): Promise<void> {
    console.log('[registerDevice] called with token:', pushToken ? pushToken.slice(0, 20) + '…' : null);
    if (!pushToken) {
        console.warn('[registerDevice] no push token — skipping');
        return;
    }
    try {
        await api.put('/users/me/device', {
            push_token: pushToken,
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            device_model: Platform.OS === 'ios' ? 'iOS Device' : 'Android Device',
        });
        console.log('[registerDevice] ✓ device_info put to /users/me');
        logger.info('Device registered for push notifications');
    } catch (error) {
        console.error('[registerDevice] ✗ failed:', error);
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
    phoneNumber?: string,
): Promise<void> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/signup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                invite_code: inviteCode,
                name,
                ...(email ? { email } : {}),
                ...(phoneNumber ? { phone_number: phoneNumber } : {}),
                password,
            }),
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
            const detail = data.detail;
            const msg = Array.isArray(detail)
                ? detail.map((e: any) => e.msg || JSON.stringify(e)).join('; ')
                : detail || data.message || `Registration failed (${response.status})`;
            throw new Error(msg);
        }
    } catch (e) {
        logger.error('[authService] signUpResponder failed:', e);
        throw e;
    }
}

/**
 * Log in with email + password. Stores the JWT token and user profile.
 */
export async function loginResponder(email: string, password: string): Promise<AuthState> {
    try {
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

        // Backend returns: { access_token, refresh_token, token_type, user: UserOut }
        const { access_token, refresh_token, user } = data;

        if (!access_token) {
            throw new Error('No token received from server.');
        }

        // Store JWT + refresh token so future apiRequest calls are authenticated
        // and /auth/refresh has a token to send once the access token expires.
        await setTokens(access_token, refresh_token);
        setLoginInProgress(true); // Prevent session-expired handler during post-login setup

        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);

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
    } catch (e) {
        logger.error('[authService] loginResponder failed:', e);
        throw e;
    }
}

/**
 * Log out — revoke the refresh token family server-side, then clear local storage.
 */
export async function logoutResponder(): Promise<void> {
    try {
        const refreshToken = await getRefreshToken();
        if (refreshToken) {
            const response = await fetch(`${API_BASE_URL}/auth/logout`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token: refreshToken }),
            });
            if (!response.ok) {
                logger.warn(`[authService] backend logout returned ${response.status} (continuing local logout)`);
            }
        }
    } catch (e) {
        logger.error('[authService] backend logout failed (continuing local logout):', e);
    }
    await clearTokens();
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
 * Send a one-time passcode to the given phone number.
 * Always returns 200 — never reveals whether the number is registered.
 */
export async function requestPhoneOtp(phoneNumber: string): Promise<void> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/phone/request-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone_number: phoneNumber }),
        });
        if (!response.ok) {
            throw new Error(`Failed to send OTP (${response.status})`);
        }
    } catch (e) {
        logger.error('[authService] requestPhoneOtp failed:', e);
        throw e;
    }
}

/**
 * Verify a phone OTP. For new users, supply name + circleName to create the
 * first circle inline. Returns an AuthState — same shape as loginResponder —
 * plus an isNewUser flag so the caller can route to onboarding if needed.
 */
export async function loginWithPhone(
    phoneNumber: string,
    code: string,
    name?: string,
    circleName?: string,
): Promise<{ authState: AuthState; isNewUser: boolean }> {
    try {
        const body: Record<string, string> = { phone_number: phoneNumber, code };
        if (name) body.name = name;
        if (circleName) body.care_group_name = circleName;

        const response = await fetch(`${API_BASE_URL}/auth/phone/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });

        const contentType = response.headers.get('content-type');
        let data: any = {};
        try {
            if (contentType?.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                data = { detail: text || `OTP verification failed (${response.status})` };
            }
        } catch {
            data = { detail: `OTP verification failed (${response.status})` };
        }

        if (!response.ok) {
            throw new Error(data.detail || data.message || `OTP verification failed (${response.status})`);
        }

        const { access_token, refresh_token, user, is_new_user } = data;
        if (!access_token) throw new Error('No token received from server.');

        await setTokens(access_token, refresh_token);
        setLoginInProgress(true); // Prevent session-expired handler during post-login setup

        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);

        const profile: any = { ...(user || {}), role: mobileRole, status: 'AVAILABLE' };
        const authState: AuthState = { isAuthenticated: true, role: mobileRole, responderProfile: profile };

        await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
        await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));
        logger.info(`Phone login as ${mobileRole}:`, profile.name || phoneNumber);

        return { authState, isNewUser: !!is_new_user };
    } catch (e) {
        logger.error('[authService] loginWithPhone failed:', e);
        throw e;
    }
}

/**
 * Send a one-time passcode to the given email address.
 * Always returns 200 — never reveals whether the address is registered.
 */
export async function requestEmailOtp(email: string): Promise<void> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/email/request-otp`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        if (!response.ok) {
            throw new Error(`Failed to send code (${response.status})`);
        }
    } catch (e) {
        logger.error('[authService] requestEmailOtp failed:', e);
        throw e;
    }
}

/**
 * Verify an email OTP for sign-in. Stores the JWT token and user profile —
 * same shape as loginResponder. Sign-in only; does not create new accounts.
 */
export async function loginWithEmailOtp(email: string, code: string): Promise<AuthState> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/email/verify`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, code }),
        });

        const contentType = response.headers.get('content-type');
        let data: any = {};
        try {
            if (contentType?.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                data = { detail: text || `Verification failed (${response.status})` };
            }
        } catch {
            data = { detail: `Verification failed (${response.status})` };
        }

        if (!response.ok) {
            throw new Error(data.detail || data.message || `Verification failed (${response.status})`);
        }

        const { access_token, refresh_token, user } = data;
        if (!access_token) throw new Error('No token received from server.');

        await setTokens(access_token, refresh_token);
        setLoginInProgress(true); // Prevent session-expired handler during post-login setup

        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);

        const profile: any = { ...(user || {}), role: mobileRole, status: 'AVAILABLE' };
        const authState: AuthState = { isAuthenticated: true, role: mobileRole, responderProfile: profile };

        await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
        await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));
        logger.info(`Email OTP login as ${mobileRole}:`, profile.name || email);

        return authState;
    } catch (e) {
        logger.error('[authService] loginWithEmailOtp failed:', e);
        throw e;
    }
}

/**
 * A user identified by phone number — returned by verifyIdentity when the
 * phone already belongs to a registered account.
 */
export interface IdentifiedUser {
    id: string;
    name: string;
    email?: string | null;
    phone_number?: string | null;
}

export interface VerifyIdentityResult {
    verified: boolean;
    userExists: boolean;
    user: IdentifiedUser | null;
    verificationToken: string;
}

/**
 * Step 1 of the decoupled invite-signup flow. Consumes the phone OTP and
 * reports whether the phone belongs to an existing user — creates and logs
 * in nothing. The returned verificationToken (~15 min TTL) must be presented
 * to completeSignup to finish signup.
 */
export async function verifyIdentity(phoneNumber: string, code: string): Promise<VerifyIdentityResult> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/phone/verify-identity`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone_number: phoneNumber, code }),
        });

        const contentType = response.headers.get('content-type');
        let data: any = {};
        try {
            if (contentType?.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                data = { detail: text || `Verification failed (${response.status})` };
            }
        } catch {
            data = { detail: `Verification failed (${response.status})` };
        }

        if (!response.ok) {
            const err: any = new Error(data.detail || data.message || `Verification failed (${response.status})`);
            err.status = response.status;
            throw err;
        }

        return {
            verified: !!data.verified,
            userExists: !!data.user_exists,
            user: data.user ?? null,
            verificationToken: data.verification_token,
        };
    } catch (e) {
        logger.error('[authService] verifyIdentity failed:', e);
        throw e;
    }
}

/**
 * Step 2 of the decoupled invite-signup flow. Finalizes signup against an
 * invite code using the verificationToken from verifyIdentity — the backend
 * branches on invite type (bootstrap vs. regular) x user existence to either
 * create a new group or join an existing one. Returns a full AuthState —
 * same shape as loginResponder.
 */
export async function completeSignup(params: {
    verificationToken: string;
    inviteCode: string;
    name: string;
    email?: string;
    careGroupName?: string;
    careSubject?: import('./circleApi').CareSubject;
    relation?: string;
}): Promise<AuthState> {
    try {
        const response = await fetch(`${API_BASE_URL}/auth/signup/complete`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                verification_token: params.verificationToken,
                invite_code: params.inviteCode,
                name: params.name,
                ...(params.email ? { email: params.email } : {}),
                ...(params.careGroupName ? { care_group_name: params.careGroupName } : {}),
                ...(params.careSubject ? { care_subject: params.careSubject } : {}),
                ...(params.relation ? { relation: params.relation } : {}),
            }),
        });

        const contentType = response.headers.get('content-type');
        let data: any = {};
        try {
            if (contentType?.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                data = { detail: text || `Signup failed (${response.status})` };
            }
        } catch {
            data = { detail: `Signup failed (${response.status})` };
        }

        if (!response.ok) {
            const err: any = new Error(data.detail || data.message || `Signup failed (${response.status})`);
            err.status = response.status;
            throw err;
        }

        const { access_token, refresh_token, user } = data;
        if (!access_token) throw new Error('No token received from server.');

        await setTokens(access_token, refresh_token);
        setLoginInProgress(true); // Prevent session-expired handler during post-login setup

        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);

        const profile: any = { ...(user || {}), role: mobileRole, status: 'AVAILABLE' };
        const authState: AuthState = { isAuthenticated: true, role: mobileRole, responderProfile: profile };

        await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
        await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));
        logger.info(`Signup complete as ${mobileRole}:`, profile.name || params.name);

        return authState;
    } catch (e) {
        logger.error('[authService] completeSignup failed:', e);
        throw e;
    }
}

/**
 * Fetch all circles/orgs the current user belongs to.
 * Rethrows 401 ApiErrors so callers can handle token expiry explicitly.
 */
export async function fetchMemberships(): Promise<OrgMembership[]> {
    try {
        const data = await api.get('/auth/my-groups') as any;
        const list: any[] = Array.isArray(data) ? data : (data?.groups ?? []);
        // Normalize group_id → org_id so the rest of the app keeps working
        return list.map((g: any) => ({
            org_id: g.group_id ?? g.org_id,
            org_name: g.group_name ?? g.org_name,
            org_type: g.org_type,
            group_type: g.group_type,
            roles: Array.isArray(g.roles) ? g.roles : [],
            joined_at: g.joined_at ?? '',
        }));
    } catch (error: any) {
        if (error?.status === 401) throw error; // let callers handle session expiry
        logger.error('Failed to fetch memberships:', error);
        return [];
    }
}

/**
 * Switch the active circle/org. Returns a new JWT scoped to that org and
 * updates local auth state with the new token + role mapping.
 */
export async function switchOrg(orgId: string): Promise<AuthState> {
    try {
        const data = await api.post('/auth/switch-group', { group_id: orgId }) as any;
        const { access_token, refresh_token, user } = data;
        if (!access_token) throw new Error('No token received from switch-org.');

        await setTokens(access_token, refresh_token);

        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);

        const profile: any = { ...(user || {}), role: mobileRole, status: 'AVAILABLE' };
        const authState: AuthState = { isAuthenticated: true, role: mobileRole, responderProfile: profile };

        await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(authState));
        await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));

        return authState;
    } catch (e) {
        logger.error('[authService] switchOrg failed:', e);
        throw e;
    }
}

/**
 * Update the responder's profile fields (name, etc.).
 * Syncs to backend and updates local cache.
 */
export async function updateUserProfile(patch: { name?: string }): Promise<void> {
    try {
        console.log('[updateUserProfile] patch:', patch);
        const res = await api.patch('/users/me', patch);
        console.log('[updateUserProfile] response:', res);
        const [profileData, authData] = await Promise.all([
            AsyncStorage.getItem(STORAGE_KEYS.RESPONDER_PROFILE),
            AsyncStorage.getItem(STORAGE_KEYS.AUTH_STATE),
        ]);
        if (profileData) {
            const profile = { ...JSON.parse(profileData), ...patch };
            await AsyncStorage.setItem(STORAGE_KEYS.RESPONDER_PROFILE, JSON.stringify(profile));
        }
        if (authData) {
            const state = JSON.parse(authData) as AuthState;
            if (state.responderProfile) {
                Object.assign(state.responderProfile, patch);
            }
            await AsyncStorage.setItem(STORAGE_KEYS.AUTH_STATE, JSON.stringify(state));
        }
    } catch (e) {
        logger.error('[authService] updateUserProfile failed:', e);
        throw e;
    }
}

/**
 * Update the responder's availability status.
 * Syncs to backend when online, always updates local cache.
 */
export async function updateResponderStatus(status: ResponderStatus): Promise<void> {
    try {
        // Sync to backend
        if (getIsOnline()) {
            api.patch('/users/me', { status }).catch((e) => {
                logger.error('[authService] updateResponderStatus backend sync failed:', e);
            });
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
