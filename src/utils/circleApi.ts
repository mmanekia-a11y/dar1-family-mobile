import { api, apiRequest } from './apiClient';
import { logger } from './logger';
import type { CircleMember } from '../types';

export interface CareSubject {
    name: string;
    full_name?: string;
    date_of_birth?: string;
    medical_notes?: string;
}

export async function createCareGroup(
    careGroupName: string,
    careSubject?: CareSubject,
): Promise<{ access_token: string; refresh_token?: string; user: any }> {
    try {
        return await api.post('/care-groups', {
            care_group_name: careGroupName,
            ...(careSubject ? { care_subject: careSubject } : {}),
        }) as any;
    } catch (e) {
        logger.error('[circleApi] createCareGroup failed:', e);
        throw e;
    }
}

// Canonical member list — open to any active group member, includes profile_picture.
export async function getCircleMembers(orgId: string): Promise<CircleMember[]> {
    try {
        const data = await api.get(`/groups/${orgId}/members`) as any;
        return Array.isArray(data) ? data : (data?.members ?? []);
    } catch (e) {
        logger.error('[circleApi] getCircleMembers failed:', e);
        throw e;
    }
}

export interface InviteResult {
    invite_token: string;
    short_code: string;
}

export async function inviteMember(
    phoneNumber?: string,
    email?: string,
    role: 'worker' | 'responder' = 'worker',
    relation?: string,
    isAdmin?: boolean,
): Promise<InviteResult> {
    try {
        const roles = isAdmin ? [role, 'org_admin'] : [role];
        const response = await api.post('/auth/invite', {
            ...(phoneNumber ? { phone_number: phoneNumber } : {}),
            ...(email ? { email } : {}),
            roles,
            ...(relation ? { relation } : {}),
        });
        console.log('[inviteMember] response:', response);
        return response as any;
    } catch (e) {
        logger.error('[circleApi] inviteMember failed:', e);
        throw e;
    }
}

export interface InviteInfo {
    is_bootstrap: boolean;
    email?: string | null;
    phone_number?: string | null;
    invited_by?: string | null;
    org_name?: string | null;
    group_type?: string | null;
    roles: string[];
    expires_at?: string;
    short_code?: string;
    relation?: string | null;
}

export async function getInviteInfoByCode(shortCode: string): Promise<InviteInfo> {
    try {
        return await apiRequest(`/auth/invite/code/${shortCode}`, { requiresAuth: false }) as any;
    } catch (e) {
        logger.error('[circleApi] getInviteInfoByCode failed:', e);
        throw e;
    }
}

export async function triggerResponderIncident(
    groupId: string,
    userId: string,
): Promise<{ incident_id: string; incident_number: string }> {
    try {
        return await api.post(`/groups/${groupId}/members/${userId}/sos`, {}) as any;
    } catch (e) {
        logger.error('[circleApi] triggerResponderIncident failed:', e);
        throw e;
    }
}

export async function setMemberEscalation(
    groupId: string,
    userId: string,
    escalationLevel: number | null,
    contactMethods: string[],
): Promise<void> {
    try {
        await api.put(`/groups/${groupId}/members/${userId}/escalation`, {
            escalation_level: escalationLevel,
            contact_methods: contactMethods,
        });
    } catch (e) {
        logger.error('[circleApi] setMemberEscalation failed:', e);
        throw e;
    }
}

export async function updateMemberProfile(
    groupId: string,
    userId: string,
    patch: { phone_number?: string; email?: string; relation?: string; member_type?: 'worker' | 'responder' },
): Promise<void> {
    try {
        await api.patch(`/orgs/${groupId}/members/${userId}`, patch);
    } catch (e) {
        logger.error('[circleApi] updateMemberProfile failed:', e);
        throw e;
    }
}

export async function removeMember(groupId: string, userId: string): Promise<void> {
    try {
        await api.delete(`/orgs/${groupId}/members/${userId}`);
    } catch (e) {
        logger.error('[circleApi] removeMember failed:', e);
        throw e;
    }
}

export async function setMemberAdminRole(groupId: string, userId: string, grant: boolean): Promise<void> {
    try {
        await api.put(`/groups/${groupId}/members/${userId}/admin`, { grant });
    } catch (e) {
        logger.error('[circleApi] setMemberAdminRole failed:', e);
        throw e;
    }
}

export async function setMemberType(
    groupId: string,
    userId: string,
    memberType: 'worker' | 'responder',
): Promise<void> {
    try {
        await api.put(`/groups/${groupId}/members/${userId}/type`, { member_type: memberType });
    } catch (e) {
        logger.error('[circleApi] setMemberType failed:', e);
        throw e;
    }
}

