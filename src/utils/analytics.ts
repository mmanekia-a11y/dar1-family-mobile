import {
  getAnalytics,
  logEvent,
  setUserId as firebaseSetUserId,
  setUserProperty,
} from '@react-native-firebase/analytics';
import { getApp } from '@react-native-firebase/app';
import { posthog } from './posthog';

function fa() {
  try {
    return getAnalytics(getApp());
  } catch {
    return null;
  }
}

export function logScreenView(screenName: string, screenClass?: string) {
  const a = fa();
  if (a) logEvent(a, 'screen_view', { firebase_screen: screenName, firebase_screen_class: screenClass ?? screenName }).catch(() => {});
  posthog.screen(screenName);
}

export function logEmergencyTriggered(params: {
  category: string;
  trigger_source: 'immediate' | 'slider' | string;
  incident_id: string;
}) {
  const a = fa();
  if (a) logEvent(a, 'emergency_triggered', params).catch(() => {});
  posthog.capture('emergency_triggered', params);
}

export function logIncidentClosed(params: {
  incident_id: string;
  category: string;
}) {
  const a = fa();
  if (a) logEvent(a, 'incident_closed', params).catch(() => {});
  posthog.capture('incident_closed', params);
}

export function logAlertAccepted(params: { incident_id: string }) {
  const a = fa();
  if (a) logEvent(a, 'alert_accepted', params).catch(() => {});
  posthog.capture('alert_accepted', params);
}

export function logAlertDeclined(params: { incident_id: string }) {
  const a = fa();
  if (a) logEvent(a, 'alert_declined', params).catch(() => {});
  posthog.capture('alert_declined', params);
}

export function logShiftCheckin(params: { session_id: string }) {
  const a = fa();
  if (a) logEvent(a, 'shift_checkin', params).catch(() => {});
  posthog.capture('shift_checkin', params);
}

export function logShiftEmergencyActivated(params: { session_id: string }) {
  const a = fa();
  if (a) logEvent(a, 'shift_emergency_activated', params).catch(() => {});
  posthog.capture('shift_emergency_activated', params);
}

export function logLogin(role: string) {
  const a = fa();
  if (a) logEvent(a, 'login', { method: role }).catch(() => {});
  posthog.capture('login', { method: role });
}

export function logSignUp(role: string) {
  const a = fa();
  if (a) logEvent(a, 'sign_up', { method: role }).catch(() => {});
  posthog.capture('sign_up', { method: role });
}

export function setUserRole(role: string) {
  const a = fa();
  if (a) setUserProperty(a, 'role', role).catch(() => {});
  posthog.register({ role });
}

export function setUserId(uid: string | null, traits?: { name?: string; email?: string }) {
  const a = fa();
  if (a) firebaseSetUserId(a, uid).catch(() => {});
  if (uid) {
    posthog.identify(uid, traits ?? {});
  } else {
    posthog.reset();
  }
}

export function setUserOrg(orgId: string, orgName: string, orgType?: string) {
  posthog.group('organization', orgId, { name: orgName, type: orgType });
  posthog.register({ org_id: orgId, org_name: orgName });
}
