import analytics from '@react-native-firebase/analytics';

// analytics() itself can throw synchronously if the native Firebase module
// hasn't registered yet (e.g. very early startup). Every function here wraps
// the call in try/catch so analytics issues never crash app logic.

function safeAnalytics() {
  try {
    return analytics();
  } catch {
    return null;
  }
}

/** Log a screen view. Called automatically by NavigationContainer in App.tsx. */
export function logScreenView(screenName: string, screenClass?: string) {
  safeAnalytics()?.logScreenView({
    screen_name: screenName,
    screen_class: screenClass ?? screenName,
  }).catch(() => {});
}

/** Log when a user triggers an SOS / emergency incident. */
export function logEmergencyTriggered(params: {
  category: string;
  trigger_source: 'immediate' | 'slider' | string;
  incident_id: string;
}) {
  safeAnalytics()?.logEvent('emergency_triggered', params).catch(() => {});
}

/** Log when an incident is resolved / closed out. */
export function logIncidentClosed(params: {
  incident_id: string;
  category: string;
}) {
  safeAnalytics()?.logEvent('incident_closed', params).catch(() => {});
}

/** Log when a responder accepts an incoming alert. */
export function logAlertAccepted(params: { incident_id: string }) {
  safeAnalytics()?.logEvent('alert_accepted', params).catch(() => {});
}

/** Log when a responder declines an incoming alert. */
export function logAlertDeclined(params: { incident_id: string }) {
  safeAnalytics()?.logEvent('alert_declined', params).catch(() => {});
}

/** Log a shift check-in event (lone worker). */
export function logShiftCheckin(params: { session_id: string }) {
  safeAnalytics()?.logEvent('shift_checkin', params).catch(() => {});
}

/** Log when lone-worker emergency is activated from ShiftMode. */
export function logShiftEmergencyActivated(params: { session_id: string }) {
  safeAnalytics()?.logEvent('shift_emergency_activated', params).catch(() => {});
}

/** Log login. Pass the user role so you can segment by role in Firebase. */
export function logLogin(role: string) {
  safeAnalytics()?.logLogin({ method: role }).catch(() => {});
}

/** Log sign-up. */
export function logSignUp(role: string) {
  safeAnalytics()?.logSignUpEvent({ method: role }).catch(() => {});
}

/** Set persistent user properties so all subsequent events are enriched. */
export function setUserRole(role: string) {
  safeAnalytics()?.setUserProperty('role', role).catch(() => {});
}

export function setUserId(uid: string | null) {
  safeAnalytics()?.setUserId(uid).catch(() => {});
}
