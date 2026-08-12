import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { RoutineCategory, RoutineRecurrence, EventStatus, PodAssistanceNeed } from '../types';
import { MOCK_ROUTINE, normalizeCategory } from './mockData';
import { computeWellbeing } from './wellbeing';
import type { WellbeingResult } from './wellbeing';
import {
    getMyCalendarEvents,
    createCalendarEvent,
    updateCalendarEvent,
    cancelCalendarEvent,
    type BackendCalendarEvent,
    type CalendarEventType,
    type CreateCalendarEventPayload,
    type CalendarEventVisibility,
} from '../utils/calendarApi';
import {
    syncTaskReminders,
    scheduleTaskReminder,
    cancelTaskReminder,
} from '../utils/notificationService';
import { useAuth } from '../contexts/AuthContext';

export interface CalendarEvent {
    id: string;
    backendId?: string;
    title: string;
    time: string;
    category: RoutineCategory;
    recurrence: RoutineRecurrence | 'custom';
    days?: number[];
    notes?: string;
    location?: string;
    important?: boolean;
    completed?: boolean;
    /** Explicit lifecycle status; kept in sync with `completedIds` (see toggleEvent/updateEvent). */
    status?: EventStatus;
    /** Whether this event needs help from the family Pod (ride/companion), and whether that's been requested. */
    podAssistance?: PodAssistanceNeed;
    /** Who can see this event besides the creator; defaults to "private" on the backend. */
    visibility?: CalendarEventVisibility;
    date: Date;
}

export const TODAY = new Date();

export function addDays(base: Date, n: number): Date {
    const d = new Date(base);
    d.setDate(d.getDate() + n);
    return d;
}

export function isSameDay(a: Date, b: Date): boolean {
    return a.getFullYear() === b.getFullYear()
        && a.getMonth() === b.getMonth()
        && a.getDate() === b.getDate();
}

// ── Backend ↔ local mapping ──────────────────────────────

const EVENT_TYPE_TO_CATEGORY: Record<CalendarEventType, RoutineCategory> = {
    appointment: 'health_medical',
    shift: 'social_community',
    training: 'social_community',
    check_in: 'social_community',
    custom: 'other',
};

const CATEGORY_TO_EVENT_TYPE: Record<RoutineCategory, CalendarEventType> = {
    health_medical: 'appointment',
    social_community: 'shift',
    financial_legal: 'custom',
    home_services: 'custom',
    personal_errands: 'custom',
    other: 'custom',
};

// The backend has no `category` or `location` field, so both are stuffed into
// the description as leading `[key:value]` tags and stripped back out on read.
const CATEGORY_TAG_RE = /^\[category:([a-z_]+)\]/;
const LOCATION_TAG_RE = /^\[location:([^\]]*)\]/;

function mapBackendToCalendarEvent(e: BackendCalendarEvent): CalendarEvent {
    const startDt = new Date(e.start_time);
    const date = new Date(startDt.getFullYear(), startDt.getMonth(), startDt.getDate());
    const time = `${String(startDt.getHours()).padStart(2, '0')}:${String(startDt.getMinutes()).padStart(2, '0')}`;

    let recurrence: RoutineRecurrence | 'custom' = 'custom';
    let days: number[] | undefined;

    if (e.recurrence) {
        const { freq, days_of_week } = e.recurrence;
        if (freq === 'daily') {
            recurrence = 'daily';
        } else if (freq === 'weekly' && days_of_week?.length) {
            const sorted = [...days_of_week].sort();
            if (sorted.length === 5 && sorted.every((d, i) => d === i)) {
                recurrence = 'weekdays';
            } else if (sorted.length === 2 && sorted[0] === 5 && sorted[1] === 6) {
                recurrence = 'weekends';
            } else {
                recurrence = 'custom';
                // API uses 0=Mon, JS getDay() uses 0=Sun → convert
                days = days_of_week.map(d => (d + 1) % 7);
            }
        }
    }

    let category: RoutineCategory = EVENT_TYPE_TO_CATEGORY[e.event_type] ?? 'other';
    let location: string | undefined;
    let notes = e.description ?? undefined;
    if (notes) {
        if (e.event_type === 'custom') {
            const catMatch = notes.match(CATEGORY_TAG_RE);
            if (catMatch) {
                category = normalizeCategory(catMatch[1]);
                notes = notes.replace(CATEGORY_TAG_RE, '');
            }
        }
        const locMatch = notes.match(LOCATION_TAG_RE);
        if (locMatch) {
            location = decodeURIComponent(locMatch[1]) || undefined;
            notes = notes.replace(LOCATION_TAG_RE, '');
        }
        notes = notes.replace(/^\n/, '') || undefined;
    }

    return {
        id: `${e.id}-${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`,
        backendId: e.id,
        title: e.title,
        time,
        date,
        category,
        recurrence,
        days,
        notes,
        location,
        completed: false,
        status: 'not_completed',
        podAssistance: 'none',
        visibility: e.visibility ?? 'private',
    };
}

function calendarEventToPayload(e: CalendarEvent, assignedUserId?: string): CreateCalendarEventPayload {
    const [hhStr = '0', mmStr = '0'] = e.time.split(':');
    const startDt = new Date(e.date);
    startDt.setHours(parseInt(hhStr, 10), parseInt(mmStr, 10), 0, 0);
    const endDt = new Date(startDt.getTime() + 60 * 60 * 1000);

    const endsOn = new Date(startDt);
    endsOn.setMonth(endsOn.getMonth() + 6);
    const ends_on = endsOn.toISOString();

    let recurrence: CreateCalendarEventPayload['recurrence'];
    if (e.recurrence === 'daily') {
        recurrence = { freq: 'daily', interval: 1, ends_on };
    } else if (e.recurrence === 'weekdays') {
        recurrence = { freq: 'weekly', interval: 1, days_of_week: [0, 1, 2, 3, 4], ends_on };
    } else if (e.recurrence === 'weekends') {
        recurrence = { freq: 'weekly', interval: 1, days_of_week: [5, 6], ends_on };
    } else if (e.recurrence === 'custom' && e.days?.length) {
        // JS (0=Sun) → API (0=Mon) conversion
        recurrence = { freq: 'weekly', interval: 1, days_of_week: e.days.map(d => (d + 6) % 7), ends_on };
    }

    const eventType = CATEGORY_TO_EVENT_TYPE[e.category];
    const needsCategoryTag = eventType === 'custom' && e.category !== 'other';
    let tags = '';
    if (needsCategoryTag) tags += `[category:${e.category}]`;
    if (e.location) tags += `[location:${encodeURIComponent(e.location)}]`;
    const description = tags
        ? `${tags}${e.notes ? `\n${e.notes}` : ''}`
        : e.notes;

    return {
        title: e.title,
        event_type: eventType,
        start_time: startDt.toISOString(),
        end_time: endDt.toISOString(),
        description,
        recurrence,
        visibility: e.visibility ?? 'private',
        ...(assignedUserId ? { assigned_user_ids: [assignedUserId] } : {}),
    };
}

// ── Mock fallback (same as before, used when API is unavailable) ─

function buildMockEvents(): CalendarEvent[] {
    const events: CalendarEvent[] = [];
    for (let offset = -1; offset <= 5; offset++) {
        const day = addDays(TODAY, offset);
        const dow = day.getDay();
        for (const item of MOCK_ROUTINE) {
            let include = false;
            if (item.recurrence === 'daily') {
                include = true;
            } else if (item.recurrence === 'weekdays') {
                include = dow >= 1 && dow <= 5;
            } else if (item.recurrence === 'weekends') {
                include = dow === 0 || dow === 6;
            } else if (item.recurrence === 'custom') {
                include = item.days?.includes(dow) ?? false;
            }
            if (include) {
                events.push({ ...item, id: `${item.id}-${offset}`, date: day, status: 'not_completed', podAssistance: 'none' });
            }
        }
    }
    events.push(
        { id: 'extra-1', title: 'Cardiology follow-up', time: '10:30', category: 'health_medical',   recurrence: 'custom', date: addDays(TODAY, 2), completed: false, status: 'not_completed', podAssistance: 'none' },
        { id: 'extra-2', title: 'Physical therapy',     time: '14:00', category: 'health_medical',    recurrence: 'custom', date: addDays(TODAY, 3), completed: false, status: 'not_completed', podAssistance: 'none' },
        { id: 'extra-3', title: 'Family video call',    time: '11:00', category: 'social_community',  recurrence: 'custom', date: addDays(TODAY, 4), completed: false, status: 'not_completed', podAssistance: 'none' },
    );
    return events;
}

let _nextId = 1000;

interface RoutineContextValue {
    events: CalendarEvent[];
    isLoading: boolean;
    completedIds: Set<string>;
    toggleEvent: (id: string) => void;
    addEvent: (event: CalendarEvent) => Promise<void>;
    updateEvent: (id: string, changes: Partial<Omit<CalendarEvent, 'id'>>) => void;
    deleteEvent: (id: string, cancelAll?: boolean) => void;
    loadMonth: (month: Date) => Promise<void>;
    /** Re-fetches the loaded window against the backend — for events created/patched outside addEvent/updateEvent. */
    refreshEvents: () => Promise<void>;
    newEventId: () => string;
    todayEvents: CalendarEvent[];
    nextTodayEvent: CalendarEvent | null;
    wellbeing: WellbeingResult;
}

const RoutineContext = createContext<RoutineContextValue | null>(null);

const MOCK_EVENTS = buildMockEvents();
const MOCK_COMPLETED = new Set<string>(MOCK_EVENTS.filter(e => e.completed).map(e => e.id));

export function RoutineProvider({ children }: { children: React.ReactNode }) {
    const { authState, isLoading: authLoading } = useAuth();
    const userId = authState.responderProfile?.id;

    const [events, setEvents]             = useState<CalendarEvent[]>([]);
    const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
    const [isLoading, setIsLoading]       = useState(true);
    const eventsRef                        = useRef<CalendarEvent[]>([]);
    const loadedMonthsRef                  = useRef<Set<string>>(new Set());

    useEffect(() => { eventsRef.current = events; }, [events]);

    // Wait for auth to resolve before fetching — avoids the race where this
    // effect fires before AuthProvider has restored the token from storage.
    useEffect(() => {
        if (authLoading) return;

        if (!authState.isAuthenticated) {
            setIsLoading(false);
            return;
        }

        const rangeStart = addDays(TODAY, -1);
        const rangeEnd   = addDays(TODAY, 30);

        getMyCalendarEvents(rangeStart.toISOString(), rangeEnd.toISOString())
            .then(apiEvents => {
                const mapped = apiEvents.map(mapBackendToCalendarEvent);
                setEvents(mapped);
                setCompletedIds(new Set());
                syncTaskReminders(mapped).catch(() => {});
                // Only mark a month as loaded if the fetch covered its ENTIRE span.
                // A partial month (e.g. Aug 1–5 from a +30-day window) must NOT be
                // marked — otherwise loadMonth skips it and the rest of August is never fetched.
                const cur = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), 1);
                const markedKeys: string[] = [];
                while (cur <= rangeEnd) {
                    const monthLastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0);
                    if (monthLastDay <= rangeEnd) {
                        const k = `${cur.getFullYear()}-${cur.getMonth()}`;
                        loadedMonthsRef.current.add(k);
                        markedKeys.push(k);
                    }
                    cur.setMonth(cur.getMonth() + 1);
                }
                console.log(`[loadMonth] INIT  marked=[${markedKeys.join(', ')}]  totalEvents=${mapped.length}`);
            })
            .catch(() => {})
            .finally(() => setIsLoading(false));
    }, [authLoading, authState.isAuthenticated]);

    // Re-fetches the whole loaded window (today ±1/+30 days) and resets the
    // loaded-months tracker to match. Shared by addEvent and anything else
    // that creates/patches events directly against the backend and needs the
    // new state to show up locally (e.g. the card-scan → event flow).
    const refetchWindow = useCallback(async () => {
        const rangeStart = addDays(TODAY, -1);
        const rangeEnd   = addDays(TODAY, 30);
        const apiEvents = await getMyCalendarEvents(rangeStart.toISOString(), rangeEnd.toISOString());
        const mapped = apiEvents.map(mapBackendToCalendarEvent);
        setEvents(mapped);
        syncTaskReminders(mapped).catch(() => {});
        loadedMonthsRef.current.clear();
        const cur = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), 1);
        while (cur <= rangeEnd) {
            const monthLastDay = new Date(cur.getFullYear(), cur.getMonth() + 1, 0);
            if (monthLastDay <= rangeEnd) {
                loadedMonthsRef.current.add(`${cur.getFullYear()}-${cur.getMonth()}`);
            }
            cur.setMonth(cur.getMonth() + 1);
        }
    }, []);

    const toggleEvent = useCallback((id: string) => {
        const willBeCompleted = !completedIds.has(id);
        setCompletedIds(prev => {
            const next = new Set(prev);
            if (willBeCompleted) { next.add(id); } else { next.delete(id); }
            return next;
        });
        setEvents(prev => prev.map(e => e.id === id
            ? { ...e, status: willBeCompleted ? 'completed' : 'not_completed' }
            : e));
    }, [completedIds]);

    const addEvent = useCallback(async (event: CalendarEvent): Promise<void> => {
        setEvents(prev => [...prev, event]);
        if (event.status === 'completed') {
            setCompletedIds(prev => new Set(prev).add(event.id));
        }
        scheduleTaskReminder(event).catch(() => {});
        try {
            await createCalendarEvent(calendarEventToPayload(event, userId));
            // Re-fetch so the backend-expanded recurring occurrences replace the
            // single optimistic placeholder across all dates.
            await refetchWindow();
        } catch (err) {
            console.warn('[RoutineContext] addEvent sync failed:', err);
        }
    }, [userId, refetchWindow]);

    const updateEvent = useCallback((id: string, changes: Partial<Omit<CalendarEvent, 'id'>>) => {
        setEvents(prev => prev.map(e => e.id === id ? { ...e, ...changes } : e));
        if (changes.status) {
            setCompletedIds(prev => {
                const next = new Set(prev);
                if (changes.status === 'completed') { next.add(id); } else { next.delete(id); }
                return next;
            });
        }
        const evt = eventsRef.current.find(e => e.id === id);
        if (evt) {
            const updated = { ...evt, ...changes };
            cancelTaskReminder(id).catch(() => {});
            scheduleTaskReminder(updated).catch(() => {});
            if (evt.backendId) {
                updateCalendarEvent(evt.backendId, calendarEventToPayload(updated)).catch(() => {});
            }
        }
    }, []);

    const deleteEvent = useCallback((id: string, cancelAll = false) => {
        const evt      = eventsRef.current.find(e => e.id === id);
        const backendId = evt?.backendId;

        if (cancelAll && backendId) {
            const affected = eventsRef.current.filter(e => e.backendId === backendId);
            setEvents(prev => prev.filter(e => e.backendId !== backendId));
            setCompletedIds(prev => {
                const next = new Set(prev);
                affected.forEach(e => next.delete(e.id));
                return next;
            });
            affected.forEach(e => cancelTaskReminder(e.id).catch(() => {}));
            cancelCalendarEvent(backendId, true).catch(() => {});
        } else {
            setEvents(prev => prev.filter(e => e.id !== id));
            setCompletedIds(prev => { const next = new Set(prev); next.delete(id); return next; });
            cancelTaskReminder(id).catch(() => {});
            if (backendId) {
                cancelCalendarEvent(backendId).catch(() => {});
            }
        }
    }, []);

    const loadMonth = useCallback(async (month: Date): Promise<void> => {
        const key = `${month.getFullYear()}-${month.getMonth()}`;
        const loaded = [...loadedMonthsRef.current];
        if (loadedMonthsRef.current.has(key)) {
            console.log(`[loadMonth] SKIP  key=${key}  alreadyLoaded=[${loaded.join(', ')}]`);
            return;
        }
        loadedMonthsRef.current.add(key); // optimistic — prevents duplicate in-flight fetches
        const start = new Date(month.getFullYear(), month.getMonth(), 1);
        const end   = new Date(month.getFullYear(), month.getMonth() + 1, 0, 23, 59, 59);
        console.log(`[loadMonth] FETCH key=${key}  range=${start.toISOString()} → ${end.toISOString()}  loadedSoFar=[${loaded.join(', ')}]`);
        try {
            const apiEvents = await getMyCalendarEvents(start.toISOString(), end.toISOString());
            const mapped = apiEvents.map(mapBackendToCalendarEvent);
            console.log(`[loadMonth] DONE  key=${key}  eventsReturned=${apiEvents.length}  mapped=${mapped.length}`);
            setEvents(prev => {
                const map = new Map(prev.map(e => [e.id, e]));
                mapped.forEach(e => map.set(e.id, e));
                return Array.from(map.values());
            });
        } catch (err) {
            loadedMonthsRef.current.delete(key); // allow retry on failure
            console.warn(`[loadMonth] ERROR key=${key}`, err);
        }
    }, []);

    const newEventId = useCallback(() => `custom-${_nextId++}`, []);

    const todayEvents = useMemo(
        () => events
            .filter(e => isSameDay(e.date, TODAY))
            .sort((a, b) => a.time.localeCompare(b.time)),
        [events],
    );

    const nextTodayEvent = useMemo(
        () => todayEvents.find(e => !completedIds.has(e.id)) ?? null,
        [todayEvents, completedIds],
    );

    const wellbeing = useMemo(() => {
        const items = todayEvents.map(e => ({ ...e, completed: completedIds.has(e.id) }));
        return computeWellbeing(items);
    }, [todayEvents, completedIds]);

    return (
        <RoutineContext.Provider value={{
            events, isLoading, completedIds,
            toggleEvent, addEvent, updateEvent, deleteEvent, loadMonth, refreshEvents: refetchWindow, newEventId,
            todayEvents, nextTodayEvent, wellbeing,
        }}>
            {children}
        </RoutineContext.Provider>
    );
}

export function useRoutine(): RoutineContextValue {
    const ctx = useContext(RoutineContext);
    if (!ctx) throw new Error('useRoutine must be used within RoutineProvider');
    return ctx;
}
