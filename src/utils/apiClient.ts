import AsyncStorage from '@react-native-async-storage/async-storage';
import Config from 'react-native-config';

// ── Configuration ───────────────────────────────────────

export const API_BASE_URL: string =
    Config.API_BASE_URL || 'https://api.dar1.ai/api/v1';
    //'https://mantle-backend.onrender.com/api/v1';

// The health check lives at the API root, not under /api/v1 or any resource path.
export const HEALTH_URL: string = API_BASE_URL.replace(/\/api\/v1\/?$/, '') + '/health';

// ── Default Headers ─────────────────────────────────────
// Identify this client to the backend on every request. Installed as a
// global fetch wrapper (rather than added to individual call sites) so it
// also covers the ~15 raw fetch() calls outside this file — authService,
// mediaApi, sosApi, transcriptApi, walletApi, twilioVoice, capabilitiesApi —
// without having to touch each one or risk missing a future call site.
// Scoped to the API's origin so third-party requests (e.g. Google Maps
// geocoding) never get these headers.
const CLIENT_APP = 'dar1-family';
const CLIENT_VERSION = 'v23';
const API_ORIGIN = new URL(API_BASE_URL).origin;

const nativeFetch = (globalThis as any).fetch;
(globalThis as any).fetch = (input: any, init: any = {}) => {
    const url = typeof input === 'string' ? input : input?.url ?? String(input);
    if (url.startsWith(API_ORIGIN)) {
        init = {
            ...init,
            headers: {
                'X-Client-App': CLIENT_APP,
                'X-Client-Version': CLIENT_VERSION,
                ...init.headers,
            },
        };
    }
    return nativeFetch(input, init);
};

const TOKEN_KEY = '@mantle_access_token';
const REFRESH_KEY = '@mantle_refresh_token';

// ── Token Management ────────────────────────────────────

let accessToken: string | null = null;
let _isAuthenticated = false;

export function isClientAuthenticated(): boolean {
    return _isAuthenticated;
}

export async function setTokens(access: string, refresh?: string): Promise<void> {
    accessToken = access;
    _isAuthenticated = true;
    await AsyncStorage.setItem(TOKEN_KEY, access);
    if (refresh) {
        await AsyncStorage.setItem(REFRESH_KEY, refresh);
    }
}

export async function getAccessToken(): Promise<string | null> {
    if (accessToken) return accessToken;
    accessToken = await AsyncStorage.getItem(TOKEN_KEY);
    return accessToken;
}

export function getCachedToken(): string | null {
    return accessToken;
}

export async function getRefreshToken(): Promise<string | null> {
    return AsyncStorage.getItem(REFRESH_KEY);
}

export async function clearTokens(): Promise<void> {
    accessToken = null;
    _isAuthenticated = false;
    await AsyncStorage.multiRemove([TOKEN_KEY, REFRESH_KEY]);
}

// ── Network Connectivity ────────────────────────────────

let isOnline = true;

export function getIsOnline(): boolean {
    return isOnline;
}

async function checkConnectivity(): Promise<boolean> {
    try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        await fetch(HEALTH_URL, { signal: controller.signal });
        clearTimeout(timeout);
        isOnline = true;
        return true;
    } catch (e) {
        console.log("Network error", e);
        isOnline = false;
        return false;
    }
}

// ── API Response Types ──────────────────────────────────

export interface ApiResponse<T = unknown> {
    success: boolean;
    data?: T;
    error?: string;
    timestamp: string;
}

export class ApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
        super(message);
        this.name = 'ApiError';
        this.status = status;
    }
}

// ── Core Request Function ───────────────────────────────

interface RequestOptions {
    method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
    requiresAuth?: boolean;
    timeout?: number;
    _retried?: boolean;
    suppressSessionExpiry?: boolean;
}

export async function apiRequest<T>(
    endpoint: string,
    options: RequestOptions = {}
): Promise<ApiResponse<T>> {
    const {
        method = 'GET',
        body,
        headers = {},
        requiresAuth = true,
        timeout = 10000,
        _retried = false,
        suppressSessionExpiry = false,
    } = options;

    const url = `${API_BASE_URL}${endpoint}`;

    // Block any authenticated request if the client is not signed in.
    // This prevents backend calls after a logout or 403 until the user
    // logs in again (which calls setTokens and sets _isAuthenticated = true).
    if (requiresAuth && !_isAuthenticated) {
        throw new ApiError('Not authenticated. Please sign in.', 401);
    }

    // Build headers
    const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        ...headers,
    };

    if (requiresAuth) {
        const token = await getAccessToken();
        if (token) {
            reqHeaders['Authorization'] = `Bearer ${token}`;
        }
    }

    // Timeout controller
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
        const response = await fetch(url, {
            method,
            headers: reqHeaders,
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal,
        });

        clearTimeout(timeoutId);
        isOnline = true;

        // ── Safe Response Parsing ───────────────────────────
        let data: any = null;
        const contentType = response.headers.get('content-type');

        try {
            if (contentType && contentType.includes('application/json')) {
                data = await response.json();
            } else {
                const text = await response.text();
                data = { error: text || `Request failed (${response.status})` };
            }
        } catch (e) {
            data = { error: `Failed to parse response (${response.status})` };
        }

        if (!response.ok) {
            // Handle 401 — token expired, retry once after refresh
            if (response.status === 401 && !_retried) {
                const refreshed = await attemptTokenRefresh();
                if (refreshed) {
                    return apiRequest<T>(endpoint, { ...options, _retried: true });
                }
                // Refresh itself failed (not just an expired access token) — caller
                // asked us not to force a logout/session-expired redirect for this
                // request, so surface a plain 401 instead.
                if (suppressSessionExpiry) {
                    throw new ApiError('Unauthorized', 401);
                }
                await clearTokens();
                if (!_loginInProgress) _onSessionExpired?.();
                throw new ApiError('Session expired. Please login again.', 401);
            }

            // Handle 403 — authenticated but not authorized (do NOT clear tokens or redirect)
            if (response.status === 403) {
                const detail = typeof data?.detail === 'string' ? data.detail : '';
                if (detail.toLowerCase().includes('trial') || detail.toLowerCase().includes('subscription')) {
                    _onSubscriptionExpired?.(detail);
                }
                throw new ApiError(detail || 'Access denied', 403);
            }

            const rawError = data?.error ?? data?.detail;
            const errorMessage =
                typeof rawError === 'string' ? rawError :
                Array.isArray(rawError) ? rawError.map((e: any) => e?.msg ?? JSON.stringify(e)).join('; ') :
                rawError?.message ?? JSON.stringify(rawError) ??
                `Request failed (${response.status})`;
            throw new ApiError(errorMessage, response.status);
        }

        // Unwrap successResponse if present
        if (data && data.success === true && data.data !== undefined) {
            return data.data as ApiResponse<T>;
        }

        return data as ApiResponse<T>;
    } catch (error) {
        clearTimeout(timeoutId);
        if (error instanceof ApiError) {
            // Expected business-state errors (e.g. already cancelled) → warn, not error
            console.warn("API ERROR →", url, `[${error.status}]`, error.message);
            throw error;
        }
        // Network / unexpected error
        console.error("API REQUEST ERROR TO", url, error);
        isOnline = false;
        throw new ApiError('Network error. Working in offline mode.', 0);
    }
}

// ── Session / Subscription Callbacks ───────────────────

let _onSessionExpired: (() => void) | null = null;
let _onSubscriptionExpired: ((message: string) => void) | null = null;
let _loginInProgress = false;

export function setSessionExpiredHandler(handler: () => void): void {
    _onSessionExpired = handler;
}

export function setSubscriptionExpiredHandler(handler: (message: string) => void): void {
    _onSubscriptionExpired = handler;
}

/** Suppress session-expired handler while a fresh login is being set up. */
export function setLoginInProgress(inProgress: boolean): void {
    _loginInProgress = inProgress;
}

// ── Token Refresh ───────────────────────────────────────

// Mutex — prevents concurrent 401s from firing multiple refresh requests
let _refreshPromise: Promise<boolean> | null = null;

async function attemptTokenRefresh(): Promise<boolean> {
    if (_refreshPromise) return _refreshPromise;

    _refreshPromise = (async () => {
        try {
            const refresh_token = await AsyncStorage.getItem(REFRESH_KEY);
            if (!refresh_token) return false;

            const response = await fetch(`${API_BASE_URL}/auth/refresh`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ refresh_token }),
            });

            if (!response.ok) {
                console.warn('[apiClient] Token refresh rejected by server:', response.status);
                return false;
            }

            const data = await response.json();
            if (data.access_token) {
                // Backend rotates the refresh token on every /auth/refresh and has
                // reuse detection: replaying a consumed refresh token revokes the
                // whole family. Persist the rotated refresh_token, or the next
                // refresh replays the stale one and gets signed out.
                await setTokens(data.access_token, data.refresh_token);
                return true;
            }
            return false;
        } catch (e) {
            console.error('[apiClient] Token refresh failed:', e);
            return false;
        } finally {
            _refreshPromise = null;
        }
    })();

    return _refreshPromise;
}

// ── Convenience Methods ─────────────────────────────────

export const api = {
    get: <T>(endpoint: string) =>
        apiRequest<T>(endpoint, { method: 'GET' }),

    post: <T>(endpoint: string, body: unknown) =>
        apiRequest<T>(endpoint, { method: 'POST', body }),

    patch: <T>(endpoint: string, body: unknown) =>
        apiRequest<T>(endpoint, { method: 'PATCH', body }),

    put: <T>(endpoint: string, body: unknown) =>
        apiRequest<T>(endpoint, { method: 'PUT', body }),

    putSafe: <T>(endpoint: string, body: unknown) =>
        apiRequest<T>(endpoint, { method: 'PUT', body, suppressSessionExpiry: true }),

    delete: <T>(endpoint: string) =>
        apiRequest<T>(endpoint, { method: 'DELETE' }),

    checkOnline: checkConnectivity,
};
