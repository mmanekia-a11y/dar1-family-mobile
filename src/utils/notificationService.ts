import notifee, {
    AndroidCategory,
    AndroidImportance,
    AndroidVisibility,
    TriggerType,
    type TimestampTrigger,
} from '@notifee/react-native';
import { Platform } from 'react-native';
import type { FirebaseMessagingTypes } from '@react-native-firebase/messaging';
import type { CalendarEvent } from '../care/RoutineContext';
import type { MemberPreferences } from '../types';

// ── Pending navigation (background tap bridge) ────────────────────────────────
// When a Notifee notification is tapped while the app is backgrounded, the React
// tree isn't mounted yet. We stash the data here and consume it once App mounts.

let _pendingNotificationData: Record<string, any> | null = null;

export function setPendingNotificationData(data: Record<string, any>): void {
    _pendingNotificationData = data;
}

export function consumePendingNotificationData(): Record<string, any> | null {
    const data = _pendingNotificationData;
    _pendingNotificationData = null;
    return data;
}

// ── Preferences cache ─────────────────────────────────────────────────────────

let _prefs: MemberPreferences = {};

/** Call this whenever member preferences load or change so notification gating stays current. */
export function setNotificationPreferences(prefs: MemberPreferences): void {
    _prefs = prefs;
}

function isInQuietHours(): boolean {
    const qh = _prefs.quiet_hours;
    if (!qh?.start || !qh?.end) return false;
    const now = new Date();
    const [sh, sm] = qh.start.split(':').map(Number);
    const [eh, em] = qh.end.split(':').map(Number);
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const startMins = (sh ?? 0) * 60 + (sm ?? 0);
    const endMins   = (eh ?? 0) * 60 + (em ?? 0);
    if (startMins <= endMins) return nowMins >= startMins && nowMins < endMins;
    // overnight span (e.g. 22:00 – 07:00)
    return nowMins >= startMins || nowMins < endMins;
}

// ── Channel IDs ───────────────────────────────────────────────────────────────
export const CHANNEL_TASK      = 'task_reminders';
export const CHANNEL_SOS       = 'sos_alerts';
export const CHANNEL_CHAT      = 'chat_messages';
export const CHANNEL_GEOFENCE  = 'geofence_alerts';
export const CHANNEL_WELLBEING = 'wellbeing_updates';

// ── Android channel setup ─────────────────────────────────────────────────────

export async function setupNotificationChannels(): Promise<void> {
    if (Platform.OS !== 'android') return;
    await Promise.all([
        notifee.createChannel({
            id: CHANNEL_TASK,
            name: 'Task Reminders',
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            vibration: true,
        }),
        notifee.createChannel({
            id: CHANNEL_SOS,
            name: 'SOS Alerts',
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            vibration: true,
            lights: true,
            lightColor: '#FF4444',
        }),
        notifee.createChannel({
            id: CHANNEL_CHAT,
            name: 'Messages',
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PRIVATE,
            vibration: true,
        }),
        notifee.createChannel({
            id: CHANNEL_GEOFENCE,
            name: 'Safe Zone Alerts',
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            vibration: true,
            lights: true,
            lightColor: '#F59E0B',
        }),
        notifee.createChannel({
            id: CHANNEL_WELLBEING,
            name: 'Wellbeing Updates',
            importance: AndroidImportance.DEFAULT,
            visibility: AndroidVisibility.PRIVATE,
            vibration: false,
        }),
    ]);
}

// ── Permission ────────────────────────────────────────────────────────────────

/** Requests notification permission if not yet granted. No-op if already authorized. */
async function ensurePermission(): Promise<boolean> {
    const settings = await notifee.requestPermission();
    return (
        settings.authorizationStatus === 1 || // AUTHORIZED
        settings.authorizationStatus === 2    // PROVISIONAL
    );
}

// ── Task reminder scheduling ──────────────────────────────────────────────────

/** Schedules a local reminder 10 minutes before the event. */
export async function scheduleTaskReminder(event: CalendarEvent): Promise<void> {
    const [hh = 0, mm = 0] = event.time.split(':').map(Number);
    const eventMs = new Date(event.date).setHours(hh, mm, 0, 0);
    const triggerMs = eventMs - 10 * 60 * 1000;
    if (triggerMs <= Date.now()) return;

    await setupNotificationChannels();

    const trigger: TimestampTrigger = {
        type: TriggerType.TIMESTAMP,
        timestamp: triggerMs,
    };

    await notifee.createTriggerNotification(
        {
            id: `task-${event.id}`,
            title: event.title,
            body: `Starting at ${event.time}`,
            data: { type: 'task_reminder', eventId: event.id },
            android: {
                channelId: CHANNEL_TASK,
                importance: AndroidImportance.HIGH,
                visibility: AndroidVisibility.PUBLIC,
                category: AndroidCategory.REMINDER,
                smallIcon: 'ic_launcher',
                pressAction: { id: 'default' },
            },
            ios: {
                sound: 'default',
                foregroundPresentationOptions: { badge: true, sound: true, banner: true, list: true },
            },
        },
        trigger,
    );
}

export async function cancelTaskReminder(eventId: string): Promise<void> {
    await notifee.cancelTriggerNotification(`task-${eventId}`);
}

/** Cancels all previously scheduled task reminders, then reschedules for events in the next 7 days. */
export async function syncTaskReminders(events: CalendarEvent[]): Promise<void> {
    const granted = await ensurePermission();
    if (!granted) return;

    const existing = await notifee.getTriggerNotifications();
    await Promise.all(
        existing
            .filter(n => n.notification.id?.startsWith('task-'))
            .map(n => notifee.cancelTriggerNotification(n.notification.id!)),
    );

    const now = Date.now();
    const windowEnd = now + 7 * 24 * 60 * 60 * 1000;

    const upcoming = events.filter(e => {
        const [hh = 0, mm = 0] = e.time.split(':').map(Number);
        const t = new Date(e.date).setHours(hh, mm, 0, 0);
        return t > now && t < windowEnd;
    });

    await Promise.all(upcoming.map(e => scheduleTaskReminder(e).catch(() => {})));
}

// ── Foreground FCM display ────────────────────────────────────────────────────

export async function displaySOSNotification(title: string, body: string): Promise<void> {
    await setupNotificationChannels();
    await notifee.displayNotification({
        title,
        body,
        data: { type: 'sos_alert' },
        android: {
            channelId: CHANNEL_SOS,
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            category: AndroidCategory.ALARM,
            smallIcon: 'ic_launcher',
            pressAction: { id: 'default' },
            color: '#FF4444',
        },
        ios: {
            sound: 'default',
            foregroundPresentationOptions: { badge: true, sound: true, banner: true, list: true },
        },
    });
}

export async function displayChatNotification(
    title: string,
    body: string,
    data?: Record<string, string>,
): Promise<void> {
    await setupNotificationChannels();
    await notifee.displayNotification({
        title,
        body,
        data: { type: 'chat_message', ...data },
        android: {
            channelId: CHANNEL_CHAT,
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PRIVATE,
            smallIcon: 'ic_launcher',
            pressAction: { id: 'default' },
        },
        ios: {
            sound: 'default',
            foregroundPresentationOptions: { badge: true, sound: true, banner: true, list: true },
        },
    });
}

export async function displayGeofenceNotification(
    title: string,
    body: string,
    data?: Record<string, string>,
): Promise<void> {
    await setupNotificationChannels();
    await notifee.displayNotification({
        title,
        body,
        data: { type: 'geofence_breach', ...data },
        android: {
            channelId: CHANNEL_GEOFENCE,
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            category: AndroidCategory.ALARM,
            smallIcon: 'ic_launcher',
            pressAction: { id: 'default' },
            color: '#F59E0B',
        },
        ios: {
            sound: 'default',
            foregroundPresentationOptions: { badge: true, sound: true, banner: true, list: true },
        },
    });
}

export async function displayWellbeingNotification(
    title: string,
    body: string,
    data?: Record<string, string>,
): Promise<void> {
    await setupNotificationChannels();
    await notifee.displayNotification({
        title,
        body,
        data: { type: 'wellbeing_update', ...data },
        android: {
            channelId: CHANNEL_WELLBEING,
            importance: AndroidImportance.DEFAULT,
            visibility: AndroidVisibility.PRIVATE,
            smallIcon: 'ic_launcher',
            pressAction: { id: 'default' },
        },
        ios: {
            sound: 'default',
            foregroundPresentationOptions: { badge: false, sound: false, banner: true, list: true },
        },
    });
}

// ── FCM message router ────────────────────────────────────────────────────────

const SOS_TYPES       = new Set(['sos_alert', 'emergency', 'sos_triggered', 'alert', 'incident', 'incident_triggered']);
const CHAT_TYPES      = new Set(['new_message', 'chat_message', 'direct_message', 'group_message', 'message', 'message.new']);
const GEOFENCE_TYPES  = new Set(['geofence_breach', 'geofence_re_entry']);
const WELLBEING_TYPES = new Set(['wellbeing_update', 'score_update']);

/**
 * Routes an incoming FCM message to the correct Notifee display call.
 * Call this from both the foreground `onMessage` handler and the background handler.
 */
export async function handleFCMMessage(
    message: FirebaseMessagingTypes.RemoteMessage,
): Promise<void> {
    console.log('[FCM] message.data:', JSON.stringify(message.data));
    console.log('[FCM] message.notification:', JSON.stringify(message.notification));

    if (_prefs.notification_enabled === false) return;
    if (isInQuietHours()) return;

    const msgType = (message.data?.type as string | undefined)?.toLowerCase() ?? '';
    const title = message.notification?.title ?? (message.data?.title as string | undefined) ?? 'Mantle';
    const body  = message.notification?.body  ?? (message.data?.body  as string | undefined) ?? '';

    if (SOS_TYPES.has(msgType)) {
        await displaySOSNotification(title, body);
        return;
    }

    if (CHAT_TYPES.has(msgType)) {
        const extra: Record<string, string> = {};
        if (message.data?.conversation_id) extra.conversationId = message.data.conversation_id as string;
        if (message.data?.sender_name)     extra.senderName     = message.data.sender_name     as string;
        await displayChatNotification(title, body, extra);
        return;
    }

    if (GEOFENCE_TYPES.has(msgType)) {
        const extra: Record<string, string> = { type: msgType };
        if (message.data?.user_id)    extra.userId    = message.data.user_id    as string;
        if (message.data?.breach_id)  extra.breachId  = message.data.breach_id  as string;
        await displayGeofenceNotification(title, body, extra);
        return;
    }

    if (WELLBEING_TYPES.has(msgType)) {
        const extra: Record<string, string> = {};
        if (message.data?.user_id) extra.userId = message.data.user_id as string;
        await displayWellbeingNotification(title, body, extra);
        return;
    }

    // Generic FCM notification (server sent a `notification` field) — show it so it
    // appears in foreground too (Firebase suppresses foreground notifications on Android).
    if (message.notification) {
        await setupNotificationChannels();
        await notifee.displayNotification({
            title,
            body,
            android: { channelId: CHANNEL_CHAT, smallIcon: 'ic_launcher', pressAction: { id: 'default' } },
            ios: {
                sound: 'default',
                foregroundPresentationOptions: { badge: true, sound: true, banner: true, list: true },
            },
        });
    }
}
