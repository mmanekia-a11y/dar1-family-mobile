import { api } from './apiClient';
import { logger } from './logger';
import type { Anomaly, DismissReason, MonitoringProfile } from '../types';

// ── Monitoring Profile (new endpoints) ──────────────────────────────────────

export async function getMonitoringProfile(orgId: string, userId: string): Promise<MonitoringProfile> {
    try {
        return await api.get(`/orgs/${orgId}/members/${userId}/monitoring-profile`) as any;
    } catch (e) {
        logger.error('[routineApi] getMonitoringProfile failed:', e);
        throw e;
    }
}

export async function updateMonitoringProfile(
    orgId: string,
    userId: string,
    patch: Partial<Pick<MonitoringProfile, 'geo_fence' | 'heart_rate' | 'speed' | 'inactivity' | 'battery'>>,
): Promise<MonitoringProfile> {
    try {
        return await api.put(`/orgs/${orgId}/members/${userId}/monitoring-profile`, patch) as any;
    } catch (e) {
        logger.error('[routineApi] updateMonitoringProfile failed:', e);
        throw e;
    }
}

export async function getMyMonitoringProfile(): Promise<MonitoringProfile> {
    try {
        return await api.get('/members/me/monitoring-profile') as any;
    } catch (e) {
        logger.error('[routineApi] getMyMonitoringProfile failed:', e);
        throw e;
    }
}

export async function confirmMonitoringProfile(): Promise<MonitoringProfile> {
    try {
        return await api.post('/members/me/monitoring-profile/confirm', {}) as any;
    } catch (e) {
        logger.error('[routineApi] confirmMonitoringProfile failed:', e);
        throw e;
    }
}

// ── Anomalies ────────────────────────────────────────────────────────────────

export async function getAnomaliesForUser(
    userId: string,
    limit = 50,
    includeDismissed = false,
): Promise<Anomaly[]> {
    try {
        const qs = `?limit=${limit}${includeDismissed ? '&include_dismissed=true' : ''}`;
        const data = await api.get(`/routines/users/${userId}/anomalies${qs}`) as any;
        return Array.isArray(data) ? data : (data?.anomalies ?? []);
    } catch (e) {
        logger.error('[routineApi] getAnomaliesForUser failed:', e);
        throw e;
    }
}

export async function getAnomaliesForSession(
    sessionId: string,
    includeDismissed = false,
): Promise<Anomaly[]> {
    try {
        const qs = includeDismissed ? '?include_dismissed=true' : '';
        const data = await api.get(`/routines/sessions/${sessionId}/anomalies${qs}`) as any;
        return Array.isArray(data) ? data : (data?.anomalies ?? []);
    } catch (e) {
        logger.error('[routineApi] getAnomaliesForSession failed:', e);
        throw e;
    }
}

export async function dismissAnomaly(
    sessionId: string,
    anomalyId: string,
    reason: DismissReason,
): Promise<Anomaly> {
    try {
        return await api.patch(
            `/routines/sessions/${sessionId}/anomalies/${anomalyId}/dismiss`,
            { reason },
        ) as any;
    } catch (e) {
        logger.error('[routineApi] dismissAnomaly failed:', e);
        throw e;
    }
}
