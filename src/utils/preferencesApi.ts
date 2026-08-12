import { api } from './apiClient';
import { logger } from './logger';
import type { UserPreferences, MemberPreferences } from '../types';

export async function getUserPreferences(): Promise<UserPreferences> {
    try {
        return await api.get('/users/me/preferences') as any;
    } catch (e) {
        logger.error('[preferencesApi] getUserPreferences failed:', e);
        throw e;
    }
}

export async function updateUserPreferences(patch: Partial<UserPreferences>): Promise<UserPreferences> {
    try {
        return await api.patch('/users/me/preferences', patch) as any;
    } catch (e) {
        logger.error('[preferencesApi] updateUserPreferences failed:', e);
        throw e;
    }
}

export async function getMemberPreferences(): Promise<MemberPreferences> {
    try {
        return await api.get('/members/me/preferences') as any;
    } catch (e) {
        logger.error('[preferencesApi] getMemberPreferences failed:', e);
        throw e;
    }
}

export async function updateMemberPreferences(patch: Partial<MemberPreferences>): Promise<MemberPreferences> {
    try {
        return await api.patch('/members/me/preferences', patch) as any;
    } catch (e) {
        logger.error('[preferencesApi] updateMemberPreferences failed:', e);
        throw e;
    }
}

// Group-scoped preferences (new Phase B API)

export interface SensorThreshold {
    unit?: string;
    warning_above?: number;
    critical_above?: number;
    warning_below?: number;
    critical_below?: number;
    inactivity_warning_mins?: number;
}

export interface GeofenceConfig {
    name: string;
    lat: number;
    lng: number;
    radius_m: number;
    alert_on: 'exit' | 'enter';
}

export interface MonitoringThresholds {
    sensors?: {
        heart_rate?: SensorThreshold;
        body_temp_c?: SensorThreshold;
        spo2?: SensorThreshold;
        battery?: SensorThreshold;
        movement?: SensorThreshold;
        speed_kmh?: SensorThreshold;
        [key: string]: SensorThreshold | undefined;
    };
    compound_sensors?: {
        blood_pressure?: { enabled: boolean; systolic_warning?: number; systolic_critical?: number; diastolic_warning?: number; diastolic_critical?: number };
        fall_detection?: { enabled: boolean };
        location?: { enabled: boolean };
        geofences?: GeofenceConfig[];
    };
}

// Shape returned by the monitoring-profile endpoints
export interface MonitoringProfile {
    thresholds?: MonitoringThresholds;
    weather?: { enabled: boolean };
    heartbeat_interval_seconds?: number;
    confirmed_by_user?: boolean;
    confirmed_at?: string | null;
    updated_at?: string | null;
    // Flat fields added in v042 (MonitoringProfileOut)
    geo_fence?: { lat: number; lng: number; radius_m: number } | null;
    hr_range?: { min_bpm: number; max_bpm: number } | null;
    speed_threshold_mps?: number | null;
    inactivity_threshold_m?: number | null;
}

// Legacy alias — kept so existing callers compile without touching them
export type WorkerCapabilities = MonitoringProfile;

export async function getMyMonitoringProfile(orgId: string): Promise<MonitoringProfile> {
    try {
        return await api.get(`/monitoring/members/me/monitoring-profile`) as any;
    } catch (e) {
        logger.error('[preferencesApi] getMyMonitoringProfile failed:', e);
        throw e;
    }
}

export async function updateMyMonitoringProfile(
    patch: { thresholds: MonitoringThresholds },
): Promise<MonitoringProfile> {
    try {
        return await api.put('/monitoring/members/me/monitoring-profile', patch) as any;
    } catch (e) {
        logger.error('[preferencesApi] updateMyMonitoringProfile failed:', e);
        throw e;
    }
}

export async function getMemberMonitoringProfile(orgId: string, userId: string): Promise<MonitoringProfile> {
    try {
        return await api.get(`/orgs/${orgId}/members/${userId}/monitoring-profile`) as any;
    } catch (e) {
        logger.error('[preferencesApi] getMemberMonitoringProfile failed:', e);
        throw e;
    }
}

export async function updateMemberMonitoringProfile(
    orgId: string,
    userId: string,
    patch: { thresholds: MonitoringThresholds },
): Promise<MonitoringProfile> {
    try {
        return await api.put(`/orgs/${orgId}/members/${userId}/monitoring-profile`, patch) as any;
    } catch (e) {
        logger.error('[preferencesApi] updateMemberMonitoringProfile failed:', e);
        throw e;
    }
}

// Keep old names pointing at the new functions so SettingsScreen / MemberSettingsScreen compile
export async function getGroupMemberPreferences(orgId: string, userId?: string): Promise<MonitoringProfile> {
    return userId ? getMemberMonitoringProfile(orgId, userId) : getMyMonitoringProfile(orgId);
}

export async function updateGroupMemberPreferences(
    orgId: string,
    patch: Partial<MonitoringProfile>,
    userId?: string,
): Promise<MonitoringProfile> {
    if (!userId) return Promise.reject(new Error('userId required for updateGroupMemberPreferences'));
    try {
        return await api.put(`/orgs/${orgId}/members/${userId}/monitoring-profile`, patch) as any;
    } catch (e) {
        logger.error('[preferencesApi] updateGroupMemberPreferences failed:', e);
        throw e;
    }
}
