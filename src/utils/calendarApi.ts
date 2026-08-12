import { api, apiRequest } from './apiClient';
import { logger } from './logger';

export type CalendarEventType = 'shift' | 'appointment' | 'training' | 'check_in' | 'custom';
export type CalendarRecurrenceFreq = 'daily' | 'weekly' | 'monthly';
export type CalendarEventVisibility = 'public' | 'private';

export interface CalendarEventReminder {
    offset_minutes: number;
    method: 'push' | 'sms' | 'email';
}

export interface BackendCalendarEvent {
    id: string;
    title: string;
    event_type: CalendarEventType;
    start_time: string;
    end_time: string;
    description?: string | null;
    all_day?: boolean;
    recurrence?: {
        freq: CalendarRecurrenceFreq;
        interval?: number;
        days_of_week?: number[];
        ends_on?: string;
    } | null;
    status?: string;
    visibility?: CalendarEventVisibility;
}

export interface CreateCalendarEventPayload {
    title: string;
    event_type: CalendarEventType;
    start_time: string;
    end_time: string;
    description?: string;
    all_day?: boolean;
    assigned_user_ids?: string[];
    recurrence?: {
        freq: CalendarRecurrenceFreq;
        interval?: number;
        days_of_week?: number[];
        ends_on?: string;
    };
    reminders?: CalendarEventReminder[];
    /** Defaults to "private" on the backend if omitted. */
    visibility?: CalendarEventVisibility;
}

export async function getMyCalendarEvents(start: string, end: string): Promise<BackendCalendarEvent[]> {
    try {
        const res = await api.get(`/calendar/mine?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`);
        const raw = Array.isArray(res) ? res : ((res as any)?.events ?? (res as any)?.data ?? []);
        return raw as BackendCalendarEvent[];
    } catch (e) {
        logger.error('[calendarApi] getMyCalendarEvents failed:', e);
        throw e;
    }
}

export async function createCalendarEvent(data: CreateCalendarEventPayload): Promise<BackendCalendarEvent> {
    try {
        const res = await apiRequest('/calendar', { method: 'POST', body: data, suppressSessionExpiry: true });
        return ((res as any)?.data ?? res) as BackendCalendarEvent;
    } catch (e) {
        logger.error('[calendarApi] createCalendarEvent failed:', e);
        throw e;
    }
}

export async function updateCalendarEvent(
    eventId: string,
    patch: Partial<CreateCalendarEventPayload>,
): Promise<BackendCalendarEvent> {
    try {
        const res = await apiRequest(`/calendar/${eventId}`, { method: 'PATCH', body: patch, suppressSessionExpiry: true });
        return ((res as any)?.data ?? res) as BackendCalendarEvent;
    } catch (e) {
        logger.error('[calendarApi] updateCalendarEvent failed:', e);
        throw e;
    }
}

export async function cancelCalendarEvent(eventId: string, cancelFuture = false): Promise<void> {
    try {
        await apiRequest(`/calendar/${eventId}/cancel`, {
            method: 'POST',
            body: { cancel_future: cancelFuture },
            suppressSessionExpiry: true,
        });
    } catch (e) {
        logger.error('[calendarApi] cancelCalendarEvent failed:', e);
        throw e;
    }
}
