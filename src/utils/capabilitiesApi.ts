import { apiRequest, API_BASE_URL } from './apiClient';
import { getAccessToken } from './apiClient';
import { logger } from './logger';
import type { CapabilityTemplate, OrgEntitlements } from '../types';

const ENTITLEMENTS_DEFAULTS: OrgEntitlements = {
    audio_capture_enabled: false,
    voice_calls_enabled: false,
    ai_agent_enabled: false,
};

/**
 * Fetch the capability template for a group.
 * Uses group_id (not org UUID) — backend checks active_group_id membership.
 * Returns null on 403 (user lacks admin role for this group).
 */
export async function getCapabilityTemplate(groupId: string): Promise<CapabilityTemplate | null> {
    try {
        const token = await getAccessToken();
        const response = await fetch(`${API_BASE_URL}/organizations/${groupId}/capability-template`, {
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        });
        if (response.status === 403 || response.status === 404) {
            logger.warn(`[capabilitiesApi] getCapabilityTemplate returned ${response.status} for group ${groupId} (treated as non-admin)`);
            return null;
        }
        if (!response.ok) {
            logger.warn(`[capabilitiesApi] getCapabilityTemplate returned ${response.status}`);
            return null;
        }
        logger.debug(`[capabilitiesApi] getCapabilityTemplate for group ${groupId} returned:`, await response.clone().json());
        return response.json();
    } catch (e) {
        logger.error('[capabilitiesApi] getCapabilityTemplate failed:', e);
        return null;
    }
}

/**
 * Fetch org entitlements. Returns permissive defaults on 403
 * (non-admin users are not permitted to read entitlements).
 */
export async function getOrgEntitlements(orgId: string): Promise<OrgEntitlements> {
    try {
        const token = await getAccessToken();
        const response = await fetch(`${API_BASE_URL}/organizations/${orgId}/entitlements`, {
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
        });
        if (response.status === 403 || response.status === 404) {
            logger.warn(`[capabilitiesApi] getOrgEntitlements returned ${response.status} for org ${orgId} (treated as non-admin)`);
            return ENTITLEMENTS_DEFAULTS;
        }
        if (!response.ok) {
            logger.warn(`[capabilitiesApi] getOrgEntitlements returned ${response.status}`);
            return ENTITLEMENTS_DEFAULTS;
        }
        logger.debug(`[capabilitiesApi] getOrgEntitlements for org ${orgId} returned:`, await response.clone().json());
        return response.json();
    } catch (e) {
        logger.error('[capabilitiesApi] getOrgEntitlements failed:', e);
        return ENTITLEMENTS_DEFAULTS;
    }
}
