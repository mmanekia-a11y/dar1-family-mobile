import { api } from './apiClient';
import { logger } from './logger';

// ── Request types ─────────────────────────────────────────

export interface VitalsPayload {
    recorded_at: string;
    source: 'apple_health' | 'health_connect' | 'mock';
    vitals: {
        heart_rate_bpm?: number;
        spo2_pct?: number;
        steps?: number;
        steps_goal?: number;
        sleep_minutes?: number;
        sleep_deep_minutes?: number;
        sleep_rem_minutes?: number;
        sleep_bedtime?: string;
        sleep_wakeup?: string;
    };
    device?: {
        battery_pct?: number;
        is_charging?: boolean;
        connection_type?: string;
        is_connected?: boolean;
    };
    wellbeing: {
        score: number;
        band: 'green' | 'amber' | 'red';
        routine_completed: number;
        routine_total: number;
        breakdown: {
            routine_pct:     number;  // routine adherence 0–100
            heart_rate_risk: number;  // rᵢ ∈ [0,1]
            activity_risk:   number;
            battery_risk:    number;
            network_risk:    number;
            condition_base:  number;  // Y(t) ∈ [55,100]
            acute_gate:      number;  // Z(t) ∈ [0,1]
        };
    };
    session_id?: string;
}

// ── Response types ────────────────────────────────────────

export interface VitalsSubmitResponse {
    snapshot_id: string;
    wellbeing_id: string;
    recorded_at: string;
}

export interface VitalsSnapshot {
    snapshot_id: string;
    recorded_at: string;
    source: string;
    vitals: VitalsPayload['vitals'];
    device?: VitalsPayload['device'];
    wellbeing: VitalsPayload['wellbeing'];
}

export interface VitalsHistoryResponse {
    user_id: string;
    snapshots: VitalsSnapshot[];
    next_cursor?: string | null;
    total: number;
}

export type VitalsPeriod = '7d' | '30d' | '90d' | '6m' | '1y';

// ── Care endpoints ──────────────────────────────────────

export async function submitVitals(payload: VitalsPayload): Promise<VitalsSubmitResponse> {
    try {
        return await api.post('/members/me/vitals', payload) as any;
    } catch (e) {
        logger.error('[vitalsApi] submitVitals failed:', e);
        throw e;
    }
}

export interface VitalsDeleteResponse {
    deleted_count: number;
}

/**
 * Deletes the caller's own vitals/wellbeing history. Self only — there's no
 * user_id param, so this can never be called against another member's data.
 * Omit `range` (or both `from`/`to`) to delete the caller's entire history.
 */
export async function deleteMyVitalsHistory(range?: { from?: string; to?: string }): Promise<VitalsDeleteResponse> {
    try {
        const params = new URLSearchParams();
        if (range?.from) params.set('from', range.from);
        if (range?.to)   params.set('to', range.to);
        const qs = params.toString();
        return await api.delete(`/members/me/vitals${qs ? `?${qs}` : ''}`) as any;
    } catch (e) {
        logger.error('[vitalsApi] deleteMyVitalsHistory failed:', e);
        throw e;
    }
}

export async function getMyVitalsHistory(
    period: VitalsPeriod = '7d',
    metrics?: string,
    source?: string,
): Promise<VitalsHistoryResponse> {
    try {
        const params = new URLSearchParams({ period });
        if (metrics) params.set('metrics', metrics);
        if (source) params.set('source', source);
        return await api.get(`/members/me/vitals/history?${params.toString()}`) as any;
    } catch (e) {
        logger.error('[vitalsApi] getMyVitalsHistory failed:', e);
        throw e;
    }
}

export async function getMemberVitalsHistory(
    userId: string,
    period: VitalsPeriod = '7d',
): Promise<VitalsHistoryResponse> {
    try {
        return await api.get(`/members/${userId}/vitals/history?period=${period}`) as any;
    } catch (e) {
        logger.error('[vitalsApi] getMemberVitalsHistory failed:', e);
        throw e;
    }
}

export async function getMemberVitalsLatest(userId: string): Promise<VitalsSnapshot | null> {
    try {
        return await api.get(`/members/${userId}/vitals/latest`) as any;
    } catch (e) {
        logger.error('[vitalsApi] getMemberVitalsLatest failed:', e);
        throw e;
    }
}

export async function getGroupVitalsLatest(
    groupId: string,
): Promise<{ group_id: string; members: Array<{ user_id: string; name: string; latest_snapshot: VitalsSnapshot | null }> }> {
    try {
        return await api.get(`/groups/${groupId}/vitals/latest`) as any;
    } catch (e) {
        logger.error('[vitalsApi] getGroupVitalsLatest failed:', e);
        throw e;
    }
}
