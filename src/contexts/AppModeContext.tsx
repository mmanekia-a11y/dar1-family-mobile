import React, { createContext, useContext, useMemo } from 'react';
import { useAuth } from './AuthContext';

// Roles that watch/manage others — all route to ResponderDashboard
const RESPONDER_ROLES = ['responder', 'org_admin', 'guardian', 'caregiver'];
// Roles that mean "this user is the person being monitored" — routes to WorkerDashboard
const MONITORED_ROLES = ['worker', 'lone_worker'];

interface AppModeContextType {
  /** User watches/manages others — routes to ResponderDashboard */
  isResponder: boolean;
  /** User is the person being observed — routes to WorkerDashboard */
  isMonitored: boolean;
  /**
   * True → passive always-on heartbeat (POST /passive/events, no session required).
   * False → explicit shift session (POST /monitoring/sessions + check-ins).
   *
   * Currently inferred from org type. Replace this derivation with an entitlement flag
   * (e.g. entitlements.passive_monitoring_enabled) once the backend exposes it.
   */
  usePassiveMonitoring: boolean;
}

const AppModeContext = createContext<AppModeContextType>({
  isResponder: false,
  isMonitored: false,
  usePassiveMonitoring: false,
});

export function AppModeProvider({ children }: { children: React.ReactNode }) {
  const { authState, activeMembership } = useAuth();

  const value = useMemo<AppModeContextType>(() => {
    const membershipRoles: string[] = activeMembership?.roles ?? [];

    const isResponder =
      membershipRoles.some(r => RESPONDER_ROLES.includes(r));

    const isMonitored =
      !isResponder && (
        membershipRoles.some(r => MONITORED_ROLES.includes(r)) ||
        authState.role === 'LONE_WORKER'
      );

    // Passive monitoring = always-on heartbeat without an explicit session.
    // TODO: replace org_type check with entitlements.passive_monitoring_enabled.
    const usePassiveMonitoring =
      isMonitored && (
        activeMembership?.group_type === 'care_group' ||
        activeMembership?.org_type === 'personal'
      );

    return { isResponder, isMonitored, usePassiveMonitoring };
  }, [authState.role, activeMembership]);

  return <AppModeContext.Provider value={value}>{children}</AppModeContext.Provider>;
}

export function useAppMode(): AppModeContextType {
  return useContext(AppModeContext);
}

export default AppModeContext;
