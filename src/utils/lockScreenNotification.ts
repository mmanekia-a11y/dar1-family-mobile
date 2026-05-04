import notifee, {
    AndroidCategory,
    AndroidImportance,
    AndroidVisibility,
    AuthorizationStatus,
} from '@notifee/react-native';
import { Platform } from 'react-native';

const CHANNEL_ID = 'checkin_timer';
const NOTIFICATION_ID = 'checkin_countdown';

async function ensureChannel() {
    if (Platform.OS !== 'android') return;
    await notifee.createChannel({
        id: CHANNEL_ID,
        name: 'Check-in Timer',
        importance: AndroidImportance.HIGH,
        visibility: AndroidVisibility.PUBLIC,
        vibration: false,
    });
}

export async function requestNotificationPermission(): Promise<boolean> {
    const settings = await notifee.requestPermission();
    return (
        settings.authorizationStatus === AuthorizationStatus.AUTHORIZED ||
        settings.authorizationStatus === AuthorizationStatus.PROVISIONAL
    );
}

export async function showCheckInTimer(dueAtMs: number): Promise<void> {
    await ensureChannel();
    const dueTime = new Date(dueAtMs).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
    });

    await notifee.displayNotification({
        id: NOTIFICATION_ID,
        title: 'Safe Mode Active',
        body: `Next check-in due at ${dueTime}`,
        android: {
            channelId: CHANNEL_ID,
            category: AndroidCategory.SERVICE,
            ongoing: true,
            asForegroundService: false,
            showTimestamp: true,
            timestamp: dueAtMs,
            showChronometer: true,
            chronometerDirection: 'down',
            importance: AndroidImportance.HIGH,
            visibility: AndroidVisibility.PUBLIC,
            // Use the default launcher icon — change to a monochrome icon if you have one
            smallIcon: 'ic_launcher',
            pressAction: { id: 'default' },
            color: '#f59e0b',
        },
        ios: {
            // Don't interrupt when app is in foreground; show only on lock screen
            foregroundPresentationOptions: {
                badge: false,
                sound: false,
                banner: false,
                list: true,
            },
        },
    });
}

export async function cancelCheckInTimer(): Promise<void> {
    await notifee.cancelNotification(NOTIFICATION_ID);
}
