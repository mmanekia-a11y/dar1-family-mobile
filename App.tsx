import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
import CircularSpinner from './src/components/CircularSpinner';
import notifee, { EventType } from '@notifee/react-native';
import messaging from '@react-native-firebase/messaging';
import { handleFCMMessage, consumePendingNotificationData } from './src/utils/notificationService';
import { registerDevice } from './src/utils/authService';
import { subscribeToLocation } from './src/utils/locationService';
import { updateUserLocation, bufferLocationPoint } from './src/utils/monitoringService';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { logScreenView } from './src/utils/analytics';
import { PostHogProvider } from 'posthog-react-native';
import { posthog } from './src/utils/posthog';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import { AppModeProvider } from './src/contexts/AppModeContext';
import { RoutineProvider } from './src/care/RoutineContext';
import LoginScreen from './src/screens/LoginScreen';
import PhoneAuthScreen from './src/screens/b2c/PhoneAuthScreen';
import InviteAcceptScreen from './src/screens/b2c/InviteAcceptScreen';
import HomeScreen from './src/screens/HomeScreen';
import RoutineSetupScreen from './src/screens/RoutineSetupScreen';
import CalendarScreen from './src/screens/CalendarScreen';
import MyPeopleScreen from './src/screens/MyPeopleScreen';
import LocationScreen from './src/screens/LocationScreen';
import ResourcesScreen from './src/screens/ResourcesScreen';
import ActivityHistoryScreen from './src/screens/ActivityHistoryScreen';
import SafeWellbeingScreen from './src/screens/SafeWellbeingScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import GroupChatScreen from './src/screens/GroupChatScreen';
import DirectChatScreen from './src/screens/DirectChatScreen';
import MessagingInboxScreen from './src/screens/MessagingInboxScreen';
import Dar1Screen from './src/screens/Dar1Screen';
import TimelineScreen from './src/screens/TimelineScreen';
import CircleInviteScreen from './src/screens/b2c/CircleInviteScreen';

export type RootStackParamList = {
  Login: undefined;
  PhoneAuth: undefined;
  InviteAccept: { shortCode?: string; phoneNumber?: string } | undefined;
  Home: undefined;
  Settings: undefined;
  Location: undefined;
  Calendar: undefined;
  MyPeople: undefined;
  Resources: undefined;
  ActivityHistory: undefined;
  SafeWellbeing: undefined;
  RoutineSetup: undefined;
  Dar1: undefined;
  GroupChat: { pendingMessage?: string } | undefined;
  Timeline: { category: import('./src/types').IncidentCategory; incidentId: string; incidentNumber: string; initialTimeline: import('./src/types').TimelineEntry[]; triggerSource?: 'immediate' | 'slider' };
  MessagingInbox: undefined;
  DirectChat: { personId: string; personName: string; personInitials: string; personColor: string; personRelation: string; personPhotoUri?: string | null };
  CircleInvite: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const navigationRef = createNavigationContainerRef<RootStackParamList>();
const routeNameRef = { current: undefined as string | undefined };

function AppNavigator() {
  const { authState, isLoading, subscriptionExpired } = useAuth();
  const { colors, mode } = useTheme();
  const prevAuthenticated = useRef(authState.isAuthenticated);

  useEffect(() => {
    if (subscriptionExpired && navigationRef.isReady()) {
      navigationRef.navigate('InviteAccept', undefined);
    }
  }, [subscriptionExpired]);

  // Reports location to the backend for as long as the app process is alive
  // and the user is authenticated — independent of which screen is open, so
  // a user who never opens Location still shows up for their circle.
  useEffect(() => {
    if (!authState.isAuthenticated) return;
    const unsubscribe = subscribeToLocation(c => {
      updateUserLocation(c.latitude, c.longitude);
      bufferLocationPoint(c.latitude, c.longitude, c.accuracy, c.speed ?? undefined);
    });
    return unsubscribe;
  }, [authState.isAuthenticated]);

  // Post-login navigation to Home is handled explicitly by each login
  // screen once its own login call (memberships + prefs + FCM) fully resolves.
  // We only react here to a logout (authenticated -> not), which can happen
  // with no login screen mounted (e.g. session-expired handler mid-app).
  useEffect(() => {
    const wasAuthenticated = prevAuthenticated.current;
    prevAuthenticated.current = authState.isAuthenticated;

    if (wasAuthenticated && !authState.isAuthenticated && navigationRef.isReady()) {
      navigationRef.reset({ index: 0, routes: [{ name: 'Login' }] });
    }
  }, [authState.isAuthenticated]);

  if (isLoading) {
    // Matches HomeScreen's own background (not ThemeContext's colors.bg*)
    // so there's no flash of color when this gate hands off to Home.
    const homeBg = mode === 'light' ? '#f7f7f7' : '#191B21';
    return (
      <View style={{ flex: 1, backgroundColor: homeBg, alignItems: 'center', justifyContent: 'center' }}>
        <CircularSpinner size={40} color={colors.accent} />
      </View>
    );
  }

  const getInitialRoute = (): keyof RootStackParamList => {
    if (!authState.isAuthenticated) return 'Login';
    return 'Home';
  };

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bgTertiary },
      }}
      initialRouteName={getInitialRoute()}>
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="PhoneAuth" component={PhoneAuthScreen} />
      <Stack.Screen name="InviteAccept" component={InviteAcceptScreen} />
      <Stack.Screen name="Home" component={HomeScreen} />
      <Stack.Screen name="Location" component={LocationScreen} />
      <Stack.Screen name="Calendar" component={CalendarScreen} />
      <Stack.Screen name="MyPeople" component={MyPeopleScreen} />
      <Stack.Screen name="Resources" component={ResourcesScreen} />
      <Stack.Screen name="ActivityHistory" component={ActivityHistoryScreen} />
      <Stack.Screen name="SafeWellbeing" component={SafeWellbeingScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen name="RoutineSetup" component={RoutineSetupScreen} />
      <Stack.Screen name="Dar1" component={Dar1Screen} />
      <Stack.Screen name="Timeline" component={TimelineScreen} />
      <Stack.Screen name="MessagingInbox" component={MessagingInboxScreen} />
      <Stack.Screen name="GroupChat" component={GroupChatScreen} />
      <Stack.Screen name="DirectChat" component={DirectChatScreen} />
      <Stack.Screen name="CircleInvite" component={CircleInviteScreen} />
    </Stack.Navigator>
  );
}

function navigateFromNotificationData(data?: Record<string, any>) {
  if (!navigationRef.isReady()) return;
  const type = (data?.type as string | undefined)?.toLowerCase() ?? '';
  if (type === 'task_reminder' || type === 'routine_missed') {
    navigationRef.navigate('Calendar');
  } else if (type === 'wellbeing_update' || type === 'score_update') {
    navigationRef.navigate('SafeWellbeing');
  } else if (type === 'geofence_breach' || type === 'geofence_re_entry') {
    navigationRef.navigate('Location');
  } else if (
    type === 'sos_alert' || type === 'sos_triggered' ||
    type === 'emergency' || type === 'incident' || type === 'incident_triggered'
  ) {
    navigationRef.navigate('Home');
  } else if (
    type === 'chat_message' || type === 'new_message' ||
    type === 'direct_message' || type === 'group_message' || type === 'message.new'
  ) {
    navigationRef.navigate('MessagingInbox');
  }
}

export default function App() {
  useEffect(() => {
    // Clear badge count whenever the app comes to foreground
    notifee.setBadgeCount(0);

    // Local notification taps (Notifee-scheduled)
    const unsubNotifee = notifee.onForegroundEvent(({ type, detail }) => {
      if (type === EventType.PRESS) {
        navigateFromNotificationData(detail.notification?.data as Record<string, any>);
      }
    });


    // FCM foreground handler — displays the notification via Notifee and routes taps
    const unsubFCM = messaging().onMessage(handleFCMMessage);

    // Re-register with backend whenever Firebase issues a new push token
    const unsubTokenRefresh = messaging().onTokenRefresh(newToken => {
      registerDevice(newToken).catch(() => {});
    });

    // Cold-start: app opened by tapping a Notifee local notification
    notifee.getInitialNotification().then(n => {
      if (n?.notification?.data) {
        navigateFromNotificationData(n.notification.data as Record<string, any>);
      }
    });

    // Background-tap: app was backgrounded (not killed), user tapped the notification —
    // index.js stashed the data; consume it here once the React tree is ready.
    const pending = consumePendingNotificationData();
    if (pending) navigateFromNotificationData(pending);

    // Cold-start: app opened by tapping an FCM push notification
    messaging().getInitialNotification().then(msg => {
      if (msg?.data) {
        navigateFromNotificationData(msg.data as Record<string, any>);
      }
    });

    return () => {
      unsubNotifee();
      unsubFCM();
      unsubTokenRefresh();
    };
  }, []);

  return (
    <PostHogProvider client={posthog} autocapture={{ captureScreens: false }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <AuthProvider>
            <AppModeProvider>
              <RoutineProvider>
                <NavigationContainer
                  ref={navigationRef}
                  onReady={() => {
                    routeNameRef.current = navigationRef.getCurrentRoute()?.name;
                  }}
                  onStateChange={() => {
                    const previousRouteName = routeNameRef.current;
                    const currentRouteName = navigationRef.getCurrentRoute()?.name;
                    if (currentRouteName && currentRouteName !== previousRouteName) {
                      logScreenView(currentRouteName);
                    }
                    routeNameRef.current = currentRouteName;
                  }}>
                  <AppNavigator />
                </NavigationContainer>
              </RoutineProvider>
            </AppModeProvider>
          </AuthProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </PostHogProvider>
  );
}
