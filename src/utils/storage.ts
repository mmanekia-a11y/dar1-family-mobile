import AsyncStorage from '@react-native-async-storage/async-storage';
import type { IncidentDetails } from '../types';

const STORAGE_KEYS = {
    CURRENT_INCIDENT: '@mantle_current_incident',
    INCIDENT_HISTORY: '@mantle_incident_history',
};

// Generate unique incident ID
export function generateIncidentId(): string {
    const timestamp = Date.now().toString().slice(-6);
    const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
    return `INC-${timestamp}-${random}`;
}

// Get current timestamp in HH:MM:SS format
export function getCurrentTimestamp(): string {
    const now = new Date();
    return now.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

// Get detailed timestamp with milliseconds
export function getDetailedTimestamp(): string {
    const now = new Date();
    const hours = now.getHours().toString().padStart(2, '0');
    const minutes = now.getMinutes().toString().padStart(2, '0');
    const seconds = now.getSeconds().toString().padStart(2, '0');
    const ms = now.getMilliseconds().toString().padStart(2, '0').slice(0, 2);
    return `${hours}:${minutes}:${seconds}:${ms}`;
}

// Save current incident
export async function saveIncident(incident: IncidentDetails): Promise<void> {
    try {
        await AsyncStorage.setItem(STORAGE_KEYS.CURRENT_INCIDENT, JSON.stringify(incident));
    } catch (error) {
        console.error('Error saving incident:', error);
    }
}

// Load current incident
export async function loadIncident(): Promise<IncidentDetails | null> {
    try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.CURRENT_INCIDENT);
        return data ? JSON.parse(data) : null;
    } catch (error) {
        console.error('Error loading incident:', error);
        return null;
    }
}

// Clear current incident
export async function clearCurrentIncident(): Promise<void> {
    try {
        await AsyncStorage.removeItem(STORAGE_KEYS.CURRENT_INCIDENT);
    } catch (error) {
        console.error('Error clearing incident:', error);
    }
}

// Save incident to history
export async function archiveIncident(incident: IncidentDetails): Promise<void> {
    try {
        const historyData = await AsyncStorage.getItem(STORAGE_KEYS.INCIDENT_HISTORY);
        const history: IncidentDetails[] = historyData ? JSON.parse(historyData) : [];
        history.unshift(incident);
        // Keep only last 20 incidents
        const trimmed = history.slice(0, 20);
        await AsyncStorage.setItem(STORAGE_KEYS.INCIDENT_HISTORY, JSON.stringify(trimmed));
    } catch (error) {
        console.error('Error archiving incident:', error);
    }
}

// Load incident history
export async function loadIncidentHistory(): Promise<IncidentDetails[]> {
    try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.INCIDENT_HISTORY);
        return data ? JSON.parse(data) : [];
    } catch (error) {
        console.error('Error loading incident history:', error);
        return [];
    }
}

// ── Check-in toggle ────────────────────────────────────

const CHECK_IN_ENABLED_KEY = '@mantle_check_in_enabled';

export async function getCheckInEnabled(): Promise<boolean> {
    try {
        const val = await AsyncStorage.getItem(CHECK_IN_ENABLED_KEY);
        return val === null ? true : val === 'true';
    } catch { return true; }
}

export async function saveCheckInEnabled(enabled: boolean): Promise<void> {
    try {
        await AsyncStorage.setItem(CHECK_IN_ENABLED_KEY, String(enabled));
    } catch {}
}

// ── Demo mode toggle ───────────────────────────────────

const DEMO_MODE_KEY = '@mantle_demo_mode';

export async function getDemoMode(): Promise<boolean> {
    try {
        const val = await AsyncStorage.getItem(DEMO_MODE_KEY);
        return val === null ? false : val === 'true';
    } catch { return false; }
}

export async function saveDemoMode(enabled: boolean): Promise<void> {
    try {
        await AsyncStorage.setItem(DEMO_MODE_KEY, String(enabled));
    } catch {}
}

// ── Onboarding ──────────────────────────────────────────

const ONBOARDING_KEY = '@mantle_onboarding_complete';

export async function hasCompletedOnboarding(): Promise<boolean> {
    try {
        const value = await AsyncStorage.getItem(ONBOARDING_KEY);
        return value === 'true';
    } catch {
        return false;
    }
}

export async function saveOnboardingComplete(): Promise<void> {
    try {
        await AsyncStorage.setItem(ONBOARDING_KEY, 'true');
    } catch (error) {
        console.error('Error saving onboarding state:', error);
    }
}

// ── Active Incident Screen (crash/battery recovery) ────────────────────────

const ACTIVE_INCIDENT_SCREEN_KEY = '@mantle_active_incident_screen';

export interface ActiveIncidentScreen {
    screen: 'Timeline' | 'IncidentCloseout';
    params: {
        incidentId: string;
        incidentNumber: string;
        category: string | null;
    };
}

export async function saveActiveIncidentScreen(data: ActiveIncidentScreen): Promise<void> {
    try {
        await AsyncStorage.setItem(ACTIVE_INCIDENT_SCREEN_KEY, JSON.stringify(data));
    } catch (error) {
        console.error('Error saving active incident screen:', error);
    }
}

export async function loadActiveIncidentScreen(): Promise<ActiveIncidentScreen | null> {
    try {
        const data = await AsyncStorage.getItem(ACTIVE_INCIDENT_SCREEN_KEY);
        return data ? JSON.parse(data) : null;
    } catch (error) {
        console.error('Error loading active incident screen:', error);
        return null;
    }
}

export async function clearActiveIncidentScreen(): Promise<void> {
    try {
        await AsyncStorage.removeItem(ACTIVE_INCIDENT_SCREEN_KEY);
    } catch (error) {
        console.error('Error clearing active incident screen:', error);
    }
}

// ── Medical Profile ─────────────────────────────────────

const MEDICAL_KEY = '@mantle_medical_profile';

export async function saveMedicalProfile(profile: any): Promise<void> {
    try {
        await AsyncStorage.setItem(MEDICAL_KEY, JSON.stringify(profile));
    } catch (error) {
        console.error('Error saving medical profile:', error);
    }
}

export async function loadMedicalProfile(): Promise<any | null> {
    try {
        const data = await AsyncStorage.getItem(MEDICAL_KEY);
        return data ? JSON.parse(data) : null;
    } catch (error) {
        console.error('Error loading medical profile:', error);
        return null;
    }
}

