/**
 * Mock profile data (POC). In-memory only — no backend. Replace with API once
 * the routine + score functionality is finalised with the team.
 */

import type { RoutineItem, RoutineCategory, Profile, FamilyLink } from '../types';
import { COLORS } from './theme';

export const MOCK_PROFILE: Profile = {
    id: 'profile-1',
    name: 'Eleanor',
    age: 78,
    sharing: { routines: true, score: true, location: false },
};

export const MOCK_PROFILES: Profile[] = [
    MOCK_PROFILE,
    {
        id: 'profile-2',
        name: 'John',
        age: 80,
        sharing: { routines: true, score: true, location: false },
    },
    {
        id: 'profile-3',
        name: 'Priya',
        age: 74,
        sharing: { routines: true, score: true, location: false },
    },
    {
        id: 'profile-4',
        name: 'Sam',
        age: 71,
        sharing: { routines: true, score: true, location: false },
    },
    {
        id: 'profile-5',
        name: 'Alex',
        age: 76,
        sharing: { routines: true, score: true, location: false },
    },
];

export const MOCK_FAMILY: FamilyLink[] = [
    { id: 'fam-1', name: 'Sarah', relationship: 'Daughter', linked: true },
];

// A typical day. `completed` seeds the demo so the score starts mid-range (amber).
export const MOCK_ROUTINE: RoutineItem[] = [
    {
        id: 'r1',
        title: 'Morning blood pressure pill',
        time: '08:00',
        category: 'health_medical',
        recurrence: 'daily',
        notes: 'One tablet with water',
        important: true,
        completed: true,
        completedAt: new Date().toISOString(),
    },
    {
        id: 'r2',
        title: 'Breakfast',
        time: '08:30',
        category: 'personal_errands',
        recurrence: 'daily',
        completed: true,
        completedAt: new Date().toISOString(),
    },
    {
        id: 'r3',
        title: 'Morning walk',
        time: '10:00',
        category: 'social_community',
        recurrence: 'daily',
        notes: '15 minutes around the block',
        completed: false,
    },
    {
        id: 'r4',
        title: 'Lunch',
        time: '12:30',
        category: 'personal_errands',
        recurrence: 'daily',
        completed: false,
    },
    {
        id: 'r5',
        title: 'Afternoon heart medication',
        time: '14:00',
        category: 'health_medical',
        recurrence: 'daily',
        notes: 'Two tablets',
        important: true,
        completed: false,
    },
    {
        id: 'r6',
        title: 'Call with Dr. Patel',
        time: '15:30',
        category: 'health_medical',
        recurrence: 'custom',
        days: [new Date().getDay()],
        completed: false,
    },
    {
        id: 'r7',
        title: 'Evening pill',
        time: '20:00',
        category: 'health_medical',
        recurrence: 'daily',
        important: true,
        completed: false,
    },
];

export const CATEGORY_META: Record<
    RoutineItem['category'],
    { icon: string; label: string; color: string; soft: string }
> = {
    health_medical:    { icon: 'medical-services',      label: 'Health & Medical',    color: COLORS.red,     soft: COLORS.redSoft },
    financial_legal:   { icon: 'account-balance',       label: 'Financial & Legal',   color: COLORS.indigo,  soft: COLORS.indigoSoft },
    home_services:     { icon: 'home-repair-service',   label: 'Home Services',       color: COLORS.orange,  soft: COLORS.orangeSoft },
    social_community:  { icon: 'groups',                label: 'Social & Community',  color: COLORS.green,   soft: COLORS.greenSoft },
    personal_errands:  { icon: 'checklist',             label: 'Personal & Errands',  color: COLORS.primary, soft: COLORS.primarySoft },
    other:             { icon: 'all-inclusive',           label: 'Other',               color: COLORS.neutral, soft: COLORS.neutralSoft },
};

// Pre-taxonomy-update category values (e.g. an old `[category:medication]` tag
// stored on a backend event's description before the taxonomy changed to
// Health & Medical / Financial & Legal / etc.) — mapped forward so old events
// resolve to a sensible new category instead of crashing CATEGORY_META lookups.
const LEGACY_CATEGORY_MAP: Record<string, RoutineCategory> = {
    medication: 'health_medical',
    appointment: 'health_medical',
    activity: 'social_community',
    meal: 'personal_errands',
};

/** Normalizes a category value that may be a legacy (pre-update) string. */
export function normalizeCategory(raw: string | undefined | null): RoutineCategory {
    if (raw && raw in CATEGORY_META) return raw as RoutineCategory;
    if (raw && raw in LEGACY_CATEGORY_MAP) return LEGACY_CATEGORY_MAP[raw];
    return 'other';
}

/** Safe CATEGORY_META lookup for values that may come from stored/legacy data —
 * falls back to 'other' for anything unrecognized instead of returning undefined. */
export function getCategoryMeta(category: RoutineCategory | string | undefined | null) {
    return CATEGORY_META[normalizeCategory(category)];
}

/** "08:00" -> "8:00 AM" for large, friendly display. */
export function formatTime(t: string): string {
    const [hStr, m] = t.split(':');
    let h = parseInt(hStr, 10);
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${m} ${ampm}`;
}
