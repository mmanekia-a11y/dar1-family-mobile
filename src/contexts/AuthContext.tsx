import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
    getMessaging,
    registerDeviceForRemoteMessages,
    requestPermission,
    getToken,
    AuthorizationStatus,
} from '@react-native-firebase/messaging';
import { getApp } from '@react-native-firebase/app';

import type { AuthState, OrgMembership, ResponderStatus, CapabilityTemplate, OrgEntitlements, UserPreferences, MemberPreferences } from '../types';
import {
    getAuthState as loadAuthState,
    loginResponder,
    loginWithPhone,
    loginWithEmailOtp,
    verifyIdentity,
    completeSignup,
    logoutResponder,
    updateResponderStatus,
    updateUserProfile,
    registerDevice,
    fetchMemberships,
    switchOrg,
    mapRolesToMobileRole,
    type IdentifiedUser,
} from '../utils/authService';
import { setSessionExpiredHandler, setSubscriptionExpiredHandler, setLoginInProgress, getAccessToken, setTokens } from '../utils/apiClient';
import { logLogin, setUserId, setUserRole, setUserOrg } from '../utils/analytics';
import { getCapabilityTemplate, getOrgEntitlements } from '../utils/capabilitiesApi';
import { getUserPreferences, getMemberPreferences, updateUserPreferences, updateMemberPreferences } from '../utils/preferencesApi';
import { setNotificationPreferences } from '../utils/notificationService';

interface AuthContextType {
    authState: AuthState;
    isLoading: boolean;
    membershipsLoaded: boolean;
    allMemberships: OrgMembership[];
    activeMembership: OrgMembership | null;
    capabilityTemplate: CapabilityTemplate | null;
    entitlements: OrgEntitlements | null;
    userPreferences: UserPreferences | null;
    memberPreferences: MemberPreferences | null;
    subscriptionExpired: boolean;
    login: (email: string, password: string) => Promise<void>;
    loginPhone: (phoneNumber: string, code: string, name?: string, circleName?: string) => Promise<{ isNewUser: boolean }>;
    loginEmailOtp: (email: string, code: string) => Promise<void>;
    verifyPhoneIdentity: (phoneNumber: string, code: string) => Promise<{ userExists: boolean; user: IdentifiedUser | null; verificationToken: string }>;
    completeInviteSignup: (params: {
        verificationToken: string;
        inviteCode: string;
        name: string;
        email?: string;
        careGroupName?: string;
        careSubject?: import('../utils/circleApi').CareSubject;
        relation?: string;
    }) => Promise<void>;
    logout: () => Promise<void>;
    updateStatus: (status: ResponderStatus) => Promise<void>;
    setRole: (role: any) => void;
    switchCircle: (orgId: string) => Promise<void>;
    createNewCareGroup: (careGroupName: string, careSubject?: import('../utils/circleApi').CareSubject) => Promise<void>;
    refreshMemberships: () => Promise<void>;
    updateUserPrefs: (patch: Partial<UserPreferences>) => Promise<void>;
    updateMemberPrefs: (patch: Partial<MemberPreferences>) => Promise<void>;
    updateProfile: (patch: { name?: string }) => Promise<void>;
}

const defaultAuthState: AuthState = {
    isAuthenticated: false,
    role: 'INITIATOR',
};

const AuthContext = createContext<AuthContextType>({
    authState: defaultAuthState,
    isLoading: true,
    membershipsLoaded: false,
    allMemberships: [],
    activeMembership: null,
    capabilityTemplate: null,
    entitlements: null,
    userPreferences: null,
    memberPreferences: null,
    subscriptionExpired: false,
    login: async () => { },
    loginPhone: async () => ({ isNewUser: false }),
    loginEmailOtp: async () => { },
    verifyPhoneIdentity: async () => ({ userExists: false, user: null, verificationToken: '' }),
    completeInviteSignup: async () => { },
    logout: async () => { },
    updateStatus: async () => { },
    setRole: () => { },
    switchCircle: async () => { },
    createNewCareGroup: async () => { },
    refreshMemberships: async () => { },
    updateUserPrefs: async () => { },
    updateMemberPrefs: async () => { },
    updateProfile: async () => { },
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [authState, setAuthState] = useState<AuthState>(defaultAuthState);
    const [isLoading, setIsLoading] = useState(true);
    const [allMemberships, setAllMemberships] = useState<OrgMembership[]>([]);
    const [activeMembership, setActiveMembership] = useState<OrgMembership | null>(null);
    const [capabilityTemplate, setCapabilityTemplate] = useState<CapabilityTemplate | null>(null);
    const [entitlements, setEntitlements] = useState<OrgEntitlements | null>(null);
    const [userPreferences, setUserPreferences] = useState<UserPreferences | null>(null);
    const [memberPreferences, setMemberPreferences] = useState<MemberPreferences | null>(null);
    const [subscriptionExpired, setSubscriptionExpired] = useState(false);
    const [membershipsLoaded, setMembershipsLoaded] = useState(false);

    useEffect(() => {
        (async () => {
            try {
                const stored = await loadAuthState();
                if (!stored.isAuthenticated) {
                    setAuthState(stored);
                    return;
                }
                const token = await getAccessToken();
                if (!token) {
                    // No token in storage — treat as logged out
                    return;
                }
                await setTokens(token);
                let memberships: OrgMembership[] = [];
                try {
                    memberships = await fetchMemberships();
                } catch (err: any) {
                    if (err?.status === 401) {
                        // Stored token is expired — clear everything and show Login
                        await logoutResponder();
                        return;
                    }
                    // Other network errors are non-fatal; continue with empty list
                }
                setAuthState(stored);
                setAllMemberships(memberships);
                const activeOrgId = (stored.responderProfile as any)?.org_id;
                const active = memberships.find(m => m.org_id === activeOrgId) ?? memberships[0] ?? null;
                setActiveMembership(active);
                setMembershipsLoaded(true);
                if (active?.org_id) await _loadOrgData(active.org_id);
                setUserId(stored.responderProfile?.id ?? null, {
                    name: (stored.responderProfile as any)?.name,
                    email: (stored.responderProfile as any)?.email,
                });
                setUserRole(stored.role);
                if (active) setUserOrg(active.org_id, active.org_name, active.org_type);
                try {
                    const prefs = await getUserPreferences();
                    setUserPreferences(prefs);
                } catch { /* Non-fatal */ }

                // Re-register the device push token so the backend can reach this device
                // even when the token changes between sessions.
                try {
                    console.log('[FCM] startup restore: requesting permission…');
                    const m = getMessaging(getApp());
                    await registerDeviceForRemoteMessages(m);
                    const authStatus = await requestPermission(m);
                    console.log('[FCM] startup permission status:', authStatus);
                    const granted =
                        authStatus === AuthorizationStatus.AUTHORIZED ||
                        authStatus === AuthorizationStatus.PROVISIONAL;
                    if (granted) {
                        const fcmToken = await getToken(m);
                        console.log('[FCM] startup token:', fcmToken ? fcmToken.slice(0, 20) + '…' : null);
                        await registerDevice(fcmToken);
                    } else {
                        console.warn('[FCM] startup: permission not granted — status:', authStatus);
                    }
                } catch (e) {
                    console.error('[FCM] startup restore error:', e);
                }
            } catch (error) {
                console.error('Error loading auth state:', error);
            } finally {
                setIsLoading(false);
            }
        })();
    }, []);

    useEffect(() => {
        setSessionExpiredHandler(async () => {
            await logoutResponder();
            setAuthState(defaultAuthState);
            setAllMemberships([]);
            setActiveMembership(null);
            setMembershipsLoaded(false);
            setCapabilityTemplate(null);
            setEntitlements(null);
            setUserPreferences(null);
            setMemberPreferences(null);
        });
        setSubscriptionExpiredHandler(() => {
            setSubscriptionExpired(true);
        });
    }, []);

    const _loadOrgData = useCallback(async (orgId: string) => {
        try {
            const [template, orgEntitlements, memberPrefs] = await Promise.allSettled([
                getCapabilityTemplate(orgId),
                getOrgEntitlements(orgId),
                getMemberPreferences(),
            ]);
            if (template.status === 'fulfilled') setCapabilityTemplate(template.value);
            if (orgEntitlements.status === 'fulfilled') setEntitlements(orgEntitlements.value);
            if (memberPrefs.status === 'fulfilled') {
                setMemberPreferences(memberPrefs.value);
                setNotificationPreferences(memberPrefs.value);
            }
        } catch {
            // Non-fatal
        }
    }, []);

    const _postLoginSetup = useCallback(async (newState: AuthState) => {
        setAuthState(newState);
        setUserId(newState.responderProfile?.id ?? null, {
            name: (newState.responderProfile as any)?.name,
            email: (newState.responderProfile as any)?.email,
        });
        setUserRole(newState.role);
        logLogin(newState.role);

        try {
            const memberships = await fetchMemberships();
            setAllMemberships(memberships);
            const activeOrgId = (newState.responderProfile as any)?.org_id;
            const active = memberships.find(m => m.org_id === activeOrgId) ?? memberships[0] ?? null;
            setActiveMembership(active);
            if (active) setUserOrg(active.org_id, active.org_name, active.org_type);
            if (active?.org_id) await _loadOrgData(active.org_id);
        } catch {
            // Non-fatal — memberships loaded best-effort
        } finally {
            setLoginInProgress(false); // Re-enable session-expired handler
            setMembershipsLoaded(true);
        }

        try {
            const prefs = await getUserPreferences();
            setUserPreferences(prefs);
        } catch {
            // Non-fatal
        }

        try {
            console.log('[FCM] _postLoginSetup: requesting permission…');
            const m = getMessaging(getApp());
            await registerDeviceForRemoteMessages(m);
            const authStatus = await requestPermission(m);
            console.log('[FCM] permission status:', authStatus);
            const granted =
                authStatus === AuthorizationStatus.AUTHORIZED ||
                authStatus === AuthorizationStatus.PROVISIONAL;
            if (granted) {
                const token = await getToken(m);
                console.log('[FCM] token obtained:', token ? token.slice(0, 20) + '…' : null);
                await registerDevice(token);
            } else {
                console.warn('[FCM] permission not granted — status:', authStatus);
            }
        } catch (e) {
            console.error('[FCM] _postLoginSetup error:', e);
            // Non-fatal
        }
    }, []);

    const login = useCallback(async (email: string, password: string) => {
        const newState = await loginResponder(email, password);
        await _postLoginSetup(newState);
    }, [_postLoginSetup]);

    const loginPhone = useCallback(async (
        phoneNumber: string,
        code: string,
        name?: string,
        circleName?: string,
    ): Promise<{ isNewUser: boolean }> => {
        const { authState: newState, isNewUser } = await loginWithPhone(phoneNumber, code, name, circleName);
        await _postLoginSetup(newState);
        return { isNewUser };
    }, [_postLoginSetup]);

    const loginEmailOtp = useCallback(async (email: string, code: string) => {
        const newState = await loginWithEmailOtp(email, code);
        await _postLoginSetup(newState);
    }, [_postLoginSetup]);

    const verifyPhoneIdentity = useCallback(async (phoneNumber: string, code: string) => {
        const { userExists, user, verificationToken } = await verifyIdentity(phoneNumber, code);
        return { userExists, user, verificationToken };
    }, []);

    const completeInviteSignup = useCallback(async (params: {
        verificationToken: string;
        inviteCode: string;
        name: string;
        email?: string;
        careGroupName?: string;
        careSubject?: import('../utils/circleApi').CareSubject;
        relation?: string;
    }) => {
        const newState = await completeSignup(params);
        await _postLoginSetup(newState);
    }, [_postLoginSetup]);

    const logout = useCallback(async () => {
        await logoutResponder();
        setAuthState(defaultAuthState);
        setAllMemberships([]);
        setActiveMembership(null);
        setMembershipsLoaded(false);
        setCapabilityTemplate(null);
        setEntitlements(null);
        setUserPreferences(null);
        setMemberPreferences(null);
        setSubscriptionExpired(false);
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

    const switchCircle = useCallback(async (orgId: string) => {
        const newState = await switchOrg(orgId);
        setAuthState(newState);
        const active = allMemberships.find(m => m.org_id === orgId) ?? null;
        setActiveMembership(active);
        if (active) setUserOrg(active.org_id, active.org_name, active.org_type);
        await _loadOrgData(orgId);
    }, [allMemberships, _loadOrgData]);

    const createNewCareGroup = useCallback(async (
        careGroupName: string,
        careSubject?: import('../utils/circleApi').CareSubject,
    ) => {
        const { createCareGroup } = await import('../utils/circleApi');
        const data = await createCareGroup(careGroupName, careSubject) as any;
        const { access_token, refresh_token, user } = data;
        if (!access_token) throw new Error('No token received.');
        await setTokens(access_token, refresh_token);
        // Refresh memberships and switch active to the new group
        const memberships = await fetchMemberships();
        setAllMemberships(memberships);
        const roles: string[] = Array.isArray(user?.roles) ? user.roles : user?.role ? [user.role] : [];
        const mobileRole = mapRolesToMobileRole(roles);
        const newAuthState: AuthState = { isAuthenticated: true, role: mobileRole, responderProfile: { ...(user || {}), role: mobileRole, status: 'AVAILABLE' } };
        setAuthState(newAuthState);
        const activeOrgId = (user as any)?.org_id;
        const active = memberships.find(m => m.org_id === activeOrgId) ?? memberships[memberships.length - 1] ?? null;
        setActiveMembership(active);
        if (active?.org_id) await _loadOrgData(active.org_id);
    }, [_loadOrgData]);

    const refreshMemberships = useCallback(async () => {
        const memberships = await fetchMemberships();
        setAllMemberships(memberships);
    }, []);

    const updateUserPrefs = useCallback(async (patch: Partial<UserPreferences>) => {
        const updated = await updateUserPreferences(patch);
        setUserPreferences(prev => ({ ...prev, ...updated }));
    }, []);

    const updateMemberPrefs = useCallback(async (patch: Partial<MemberPreferences>) => {
        const updated = await updateMemberPreferences(patch);
        setMemberPreferences(prev => ({ ...prev, ...updated }));
        setNotificationPreferences({ ...updated });
    }, []);

    const updateProfile = useCallback(async (patch: { name?: string }) => {
        await updateUserProfile(patch);
        setAuthState(prev => ({
            ...prev,
            responderProfile: prev.responderProfile
                ? { ...prev.responderProfile, ...patch }
                : undefined,
        }));
    }, []);

    return (
        <AuthContext.Provider value={{
            authState,
            isLoading,
            membershipsLoaded,
            allMemberships,
            activeMembership,
            capabilityTemplate,
            entitlements,
            userPreferences,
            memberPreferences,
            subscriptionExpired,
            login,
            loginPhone,
            loginEmailOtp,
            verifyPhoneIdentity,
            completeInviteSignup,
            logout,
            updateStatus,
            setRole,
            switchCircle,
            createNewCareGroup,
            refreshMemberships,
            updateUserPrefs,
            updateMemberPrefs,
            updateProfile,
        }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth(): AuthContextType {
    return useContext(AuthContext);
}

export default AuthContext;
