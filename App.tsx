import React, { useState, useEffect, useRef } from 'react';
import { ActivityIndicator, DeviceEventEmitter, Linking, View } from 'react-native';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { logScreenView } from './src/utils/analytics';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { ThemeProvider, useTheme } from './src/contexts/ThemeContext';
import IdleScreen from './src/screens/IdleScreen';
import TimelineScreen from './src/screens/TimelineScreen';
import MapScreen from './src/screens/MapScreen';
import SOPScreen from './src/screens/SOPScreen';
import SummaryScreen from './src/screens/SummaryScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import LoginScreen from './src/screens/LoginScreen';
import ResponderDashboardScreen from './src/screens/ResponderDashboardScreen';
import IncomingAlertScreen from './src/screens/IncomingAlertScreen';
import IncidentCloseoutScreen from './src/screens/IncidentCloseoutScreen';
import OnboardingScreen from './src/screens/OnboardingScreen';
import IncidentHistoryScreen from './src/screens/IncidentHistoryScreen';
import MedicalIDScreen from './src/screens/MedicalIDScreen';
import LoneWorkerScreen from './src/screens/LoneWorkerScreen';
import ShiftModeScreen from './src/screens/ShiftModeScreen';
import EmergencyActiveScreen from './src/screens/EmergencyActiveScreen';
import SignUpScreen from './src/screens/SignUpScreen';
import TaskChecklistScreen from './src/screens/TaskChecklistScreen';
import CommanderDashboardScreen from './src/screens/CommanderDashboardScreen';
import {
  hasCompletedOnboarding,
  loadActiveIncidentScreen,
  clearActiveIncidentScreen,
  type ActiveIncidentScreen,
} from './src/utils/storage';
import type {
  IncidentCategory,
  TimelineEntry,
  LocationData,
  IncidentSummary,
  Incident,
  WorkerTask,
} from './src/types';

export type RootStackParamList = {
  // Onboarding
  Onboarding: undefined;
  // User screens
  Idle: undefined;
  Timeline: {
    category: IncidentCategory;
    incidentId: string;
    incidentNumber: string;
    initialTimeline: TimelineEntry[];
    triggerSource?: 'immediate' | 'slider';
    fromScreen?: 'ShiftMode';
    locationOverride?: string;
  };
  Map: {
    category: IncidentCategory;
    incidentId: string;
    incidentLocation?: LocationData;
  };
  SOP: {
    category: IncidentCategory;
    incidentId: string;
  };
  Summary: {
    incidentId: string;
    category: IncidentCategory;
    incidentData?: IncidentSummary;
  };
  Settings: undefined;
  IncidentHistory: undefined;
  LoneWorker: undefined;
  TaskChecklist: { task: WorkerTask };
  ShiftMode: { sessionId: string | null; checkInInterval: number; locationOverride?: string; locationOverrideCoords?: { lat: number; lng: number } };
  EmergencyActive: { sessionId: string | null; fromScreen?: 'ShiftMode'; locationOverride?: string };
  MedicalID: undefined;
  // Auth & Responder screens
  Login: undefined;
  SignUp: undefined;
  ResponderDashboard: undefined;
  CommanderDashboard: undefined;
  IncomingAlert: {
    incident: Incident;
  };
  IncidentCloseout: {
    incidentId: string;
    category: IncidentCategory;
  };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

// Module-level ref so recovery navigation can be triggered after the
// NavigationContainer is mounted (even from outside screen components).
const navigationRef = createNavigationContainerRef<RootStackParamList>();
const routeNameRef = { current: undefined as string | undefined };

function AppNavigator() {
  const { authState, isLoading } = useAuth();
  const { colors } = useTheme();
  const [hasOnboarded, setHasOnboarded] = useState<boolean | null>(null);
  // undefined = not yet loaded; null = loaded, nothing to recover
  const [recoveredScreen, setRecoveredScreen] = useState<ActiveIncidentScreen | null | undefined>(undefined);
  const recoveryHandled = useRef(false);
  const prevAuthenticated = useRef(authState.isAuthenticated);

  useEffect(() => {
    Promise.all([
      hasCompletedOnboarding().then(setHasOnboarded),
      loadActiveIncidentScreen().then(s => setRecoveredScreen(s ?? null)),
    ]);
  }, []);

  // Navigate to Login whenever the user transitions from authenticated → unauthenticated
  // (covers both manual logout and token expiry forcing a session clear).
  useEffect(() => {
    const wasAuthenticated = prevAuthenticated.current;
    prevAuthenticated.current = authState.isAuthenticated;

    if (wasAuthenticated && !authState.isAuthenticated && navigationRef.isReady()) {
      navigationRef.reset({ index: 0, routes: [{ name: 'Login' }] });
    }
  }, [authState.isAuthenticated]);

  // Once the navigator is rendered and a recovered screen exists, navigate to it.
  useEffect(() => {
    if (!recoveredScreen || !authState.isAuthenticated || recoveryHandled.current) return;

    const tryNavigate = () => {
      if (navigationRef.isReady()) {
        recoveryHandled.current = true;
        clearActiveIncidentScreen();
        const { screen, params } = recoveredScreen;
        if (screen === 'Timeline') {
          navigationRef.navigate('Timeline', {
            category: params.category as any,
            incidentId: params.incidentId,
            incidentNumber: params.incidentNumber,
            initialTimeline: [], // will be re-fetched from backend on mount
          });
        } else if (screen === 'IncidentCloseout') {
          navigationRef.navigate('IncidentCloseout', {
            incidentId: params.incidentId,
            category: params.category as any,
          });
        }
      } else {
        setTimeout(tryNavigate, 50);
      }
    };
    tryNavigate();
  }, [recoveredScreen, authState.isAuthenticated]);

  if (isLoading || hasOnboarded === null || recoveredScreen === undefined) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bgTertiary, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator size="large" color={colors.accent} />
      </View>
    );
  }

  const isResponder = authState.isAuthenticated && authState.role === 'RESPONDER';
  const isLoneWorker = authState.isAuthenticated && authState.role === 'LONE_WORKER';
  const isCommander = authState.isAuthenticated && authState.role === 'FACILITY_WORKER';

  const getInitialRoute = () => {
    if (!authState.isAuthenticated) return 'Login';
    if (isResponder) return 'ResponderDashboard';
    if (isCommander) return 'CommanderDashboard';
    if (isLoneWorker) return 'LoneWorker';
    if (!hasOnboarded) return 'Onboarding';
    return 'Idle';
  };

  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bgTertiary },
      }}
      initialRouteName={getInitialRoute()}>
      {/* Onboarding */}
      <Stack.Screen name="Onboarding" component={OnboardingScreen} />
      {/* Shared screens */}
      <Stack.Screen name="Idle" component={IdleScreen} />
      <Stack.Screen name="Timeline" component={TimelineScreen} />
      <Stack.Screen name="Map" component={MapScreen} />
      <Stack.Screen name="SOP" component={SOPScreen} />
      <Stack.Screen name="Summary" component={SummaryScreen} />
      <Stack.Screen name="Settings" component={SettingsScreen} />
      <Stack.Screen name="IncidentHistory" component={IncidentHistoryScreen} />
      <Stack.Screen name="MedicalID" component={MedicalIDScreen} />
      <Stack.Screen name="LoneWorker" component={LoneWorkerScreen} />
      <Stack.Screen name="TaskChecklist" component={TaskChecklistScreen} />
      <Stack.Screen name="ShiftMode" component={ShiftModeScreen} />
      <Stack.Screen name="EmergencyActive" component={EmergencyActiveScreen} />
      {/* Auth & Responder screens */}
      <Stack.Screen name="Login" component={LoginScreen} />
      <Stack.Screen name="SignUp" component={SignUpScreen} />
      <Stack.Screen name="ResponderDashboard" component={ResponderDashboardScreen} />
      <Stack.Screen name="CommanderDashboard" component={CommanderDashboardScreen} />
      <Stack.Screen
        name="IncomingAlert"
        component={IncomingAlertScreen}
        options={{ animation: 'fade' }}
      />
      <Stack.Screen name="IncidentCloseout" component={IncidentCloseoutScreen} />
    </Stack.Navigator>
  );
}

export default function App() {
  useEffect(() => {
    const handleUrl = ({ url }: { url: string }) => {
      if (url === 'mantle://checkin') {
        DeviceEventEmitter.emit('widget:checkin');
      }
    };

    // App already open — handle incoming URL
    const subscription = Linking.addEventListener('url', handleUrl);

    // App launched cold from the widget link
    Linking.getInitialURL().then(url => {
      if (url) handleUrl({ url });
    });

    return () => subscription.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider>
          <NavigationContainer
            ref={navigationRef}
            onReady={() => {
              routeNameRef.current =
                navigationRef.getCurrentRoute()?.name;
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
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

