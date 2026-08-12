/**
 * @format
 */

import { AppRegistry } from 'react-native';
import messaging from '@react-native-firebase/messaging';
import notifee, { EventType } from '@notifee/react-native';
import App from './App';
import { name as appName } from './app.json';
import { handleFCMMessage } from './src/utils/notificationService';

// FCM: wake the JS engine for data-only messages when the app is killed or backgrounded.
messaging().setBackgroundMessageHandler(handleFCMMessage);

// Notifee: keep the Android foreground service alive while background location
// sharing is active (see locationService.ts). The promise intentionally never
// resolves on its own — the service ends when notifee.stopForegroundService() runs.
notifee.registerForegroundService(() => new Promise(() => {}));

// Notifee: handle taps on Notifee-generated notifications while the app is backgrounded.
// (killed-app taps are handled by notifee.getInitialNotification() inside App.tsx)
notifee.onBackgroundEvent(async ({ type, detail }) => {
    if (type === EventType.PRESS && detail.notification?.data) {
        // Navigation happens in App.tsx once the React tree mounts.
        // Store the pending nav target so navigateFromNotificationData can pick it up.
        const { setPendingNotificationData } = require('./src/utils/notificationService');
        setPendingNotificationData(detail.notification.data);
    }
});

AppRegistry.registerComponent(appName, () => App);
