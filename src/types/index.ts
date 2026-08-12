
export type IncidentCategory = 'MEDICAL' | 'FIRE' | 'SECURITY' | null;

export type AppState = 'IDLE' | 'RECORDING' | 'ANALYZING' | 'DISPATCHED' | 'MANUAL_INPUT' | 'TIMELINE' | 'MAP' | 'SOP' | 'SUMMARY';

export type EntryType = 'AI_ACTION' | 'AI_ADVICE' | 'HUMAN_MESSAGE' | 'MEDIA' | 'AUDIO' | 'AUDIO_TRANSCRIPT' | 'USER_UPDATE';

export interface TimelineEntry {
  id: string;
  type: EntryType;
  sender?: string;
  avatar?: string;
  timestamp: string;
  content: string;
  subContent?: string;
  mediaUrl?: string;
  attachmentName?: string;
  badge?: 'ACTION' | 'ADVICE' | 'CRITICAL' | 'VOICE' | 'TEXT';
  audioDuration?: string;
  transcription?: string;
}

export interface IncidentDetails {
  id?: string;
  category: IncidentCategory;
  description: string;
  location?: {
    lat: number;
    lng: number;
    address?: string;
  };
  media: string[];
  timestamp?: string;
  status?: string;
}

export interface LocationData {
  latitude: number;
  longitude: number;
  address?: string;
}

export interface ResponderInfo {
  id: string;
  name: string;
  role: string;
  status: 'EN_ROUTE' | 'ON_SCENE' | 'STANDBY';
  location: LocationData;
  eta?: number; // in minutes
  distance?: number; // in km
}

export interface SOPItem {
  id: string;
  title: string;
  steps: string[];
  category: IncidentCategory;
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface IncidentSummary {
  incidentId: string;
  category: IncidentCategory;
  startTime: string;
  endTime?: string;
  duration?: number; // in minutes
  location?: LocationData;
  respondersCount: number;
  actionsCount: number;
  status: 'ACTIVE' | 'RESOLVED' | 'CANCELLED';
  resolution?: string;
}

export type UserRole = 'INITIATOR' | 'RESPONDER' | 'LONE_WORKER' | 'FACILITY_WORKER' | 'SENIOR' | 'FAMILY';

// ── Care Types ────────────────────────────────────────────
// POC: care persona (B2C). A person follows a daily routine; adherence drives
// a Wellbeing score that they choose to share with linked family members.

export type RoutineCategory =
  | 'health_medical'
  | 'financial_legal'
  | 'home_services'
  | 'social_community'
  | 'personal_errands'
  | 'other';

export type RoutineRecurrence = 'daily' | 'weekdays' | 'weekends' | 'custom';

/** Lifecycle state of a calendar event, set explicitly (not just derived from a
 * completed boolean) so a person or family member can flag "Needs Assistance" or
 * "Rescheduled" instead of only true/false. */
export type EventStatus = 'needs_assistance' | 'not_completed' | 'completed' | 'rescheduled';

/** Whether an event needs help from the family "Pod", and what kind. */
export type PodAssistanceNeed = 'none' | 'need_ride' | 'need_companion';

export interface RoutineItem {
  id: string;
  title: string;
  /** Local time of day, "HH:mm" (24h). */
  time: string;
  category: RoutineCategory;
  recurrence: RoutineRecurrence;
  /** For 'custom' recurrence: 0=Sun … 6=Sat. */
  days?: number[];
  /** Optional note, e.g. dosage or instructions. */
  notes?: string;
  /** Flagged items are emphasised in the UI (still equal-weight in POC scoring). */
  important?: boolean;
  /** POC: in-memory completion state for "today". */
  completed?: boolean;
  /** ISO timestamp the person marked it done. */
  completedAt?: string;
}

export interface Profile {
  id: string;
  name: string;
  /** e.g. 78 */
  age?: number;
  photoUri?: string;
  /** What the profile owner allows linked family to view. */
  sharing: {
    routines: boolean;
    score: boolean;
    location: boolean;
  };
}

export interface FamilyLink {
  id: string;
  name: string;
  relationship: string;
  /** Placeholder for the invite/link flow. */
  inviteCode?: string;
  linked: boolean;
}

// ── Health / biometrics ─────────────────────────────────
// POC: shapes mirror what HealthKit (iOS) / Health Connect (Android) expose so
// the mock source can be swapped for the real bridge without UI changes.

export type HealthSource = 'apple_health' | 'health_connect' | 'mock';

export interface HealthMetrics {
  /** Resting/most-recent heart rate, bpm. */
  heartRateBpm: number;
  /** Steps so far today + goal. */
  steps: number;
  stepsGoal: number;
  /** Last night's sleep totals, minutes. */
  sleepMinutes: number;
  /** Deep sleep last night, minutes. Only set when the source provides stage data. */
  sleepDeepMinutes?: number;
  /** REM sleep last night, minutes. Only set when the source provides stage data. */
  sleepRemMinutes?: number;
  /** ISO timestamp when the user fell asleep last night. */
  sleepBedtime?: string;
  /** ISO timestamp when the user woke up. */
  sleepWakeup?: string;
  /** Blood oxygen saturation, %. */
  spo2: number;
  /** Which platform the data came from + when it was last read. */
  source: HealthSource;
  lastSync: string; // ISO timestamp
}

export interface UserSettings {
  userId: string;
  name: string;
  role: UserRole;
  notifications: {
    enabled: boolean;
    sound: boolean;
    vibration: boolean;
  };
  location: {
    enabled: boolean;
    highAccuracy: boolean;
  };
  ai: {
    assistanceLevel: 'FULL' | 'ADVISORY' | 'MINIMAL';
    autoActions: boolean;
  };
  theme: 'dark' | 'light' | 'auto';
}

// ── Auth & Responder Types ──────────────────────────────

export type ResponderStatus = 'AVAILABLE' | 'EN_ROUTE' | 'ON_SCENE' | 'OFF_DUTY';

export interface ResponderProfile {
  id: string;
  name: string;
  role: string;
  status: ResponderStatus;
  organizationId: string;
}

export interface AuthState {
  isAuthenticated: boolean;
  role: UserRole;
  responderProfile?: ResponderProfile;
}

export type IncidentStatus = 'INCOMING' | 'ACTIVE' | 'RESOLVED' | 'CANCELLED';

export type ResolutionType = 'RESOLVED' | 'HANDED_OFF' | 'FALSE_ALARM' | 'ESCALATED';

export interface Incident {
  id: string;
  category: IncidentCategory;
  status: IncidentStatus;
  severity?: 'HIGH' | 'MEDIUM' | 'LOW';
  reporterDescription: string;
  location?: LocationData;
  timestamp: string;
  assignedResponder?: string;
  resolution?: ResolutionType;
  resolutionNotes?: string;
}

// ── Lone Worker Task Types ──────────────────────────────

export interface WorkerTask {
  id: string;
  patientName: string;
  patientAddress: string;
  scheduledTime?: string; // ISO timestamp
  taskType: 'home_visit' | 'assessment' | 'medication' | 'therapy' | 'other';
  notes?: string;
}

// ── Medical ID Types ────────────────────────────────────

export interface EmergencyContact {
  name: string;
  phone: string;
  relationship: string;
}

// ── Audio Transcript Types ──────────────────────────────

export interface TranscriptSession {
  incidentId: string;
  sessionId: string;
  startedAt: number;   // Date.now()
  chunkIndex: number;     // next index to use
  committedText: string;  // cursor into the recognizer's cumulative output — only the delta beyond this gets sent
}

export interface MedicalProfile {
  bloodType: string;
  allergies: string[];
  medications: string[];
  conditions: string[];
  emergencyContacts: EmergencyContact[];
  organDonor: boolean;
  notes: string;
}

export interface OrgMembership {
  org_id: string;
  org_name: string;
  org_type: 'personal' | 'business';
  group_type: 'care_group' | 'team';
  roles: string[];
  joined_at: string;
}

export interface CircleMemberActiveSession {
  session_id: string;
  started_at: string;
  safety_score: { score: number; band: 'green' | 'yellow' | 'red' };
}

export interface CircleMemberActiveIncident {
  incident_id: string;
  incident_number: string;
  emergency_type: string;
  severity: number;
  status: string;
  triggered_at: string;
}

export type TelemetryStatusValue = 'green' | 'yellow' | 'red';

export interface TelemetryStatus {
  heart_rate?: TelemetryStatusValue;
  battery?: TelemetryStatusValue;
  spo2?: TelemetryStatusValue;
  movement?: TelemetryStatusValue;
  location?: TelemetryStatusValue;
  fall_detected?: TelemetryStatusValue;
  weather?: TelemetryStatusValue;
  [key: string]: TelemetryStatusValue | undefined;
}

export interface LastHeartbeat {
  reported_at: string;
  level: 'info' | 'warning' | 'critical';
  safe_score: number | null;
  summary: string | null;
  telemetry_status: TelemetryStatus;
}

export interface CircleMember {
  user_id: string;
  name: string;
  phone_number: string;
  email?: string | null;
  relation?: string | null;
  status: string;
  member_type: 'worker' | 'responder';
  // Raw base64 or a data:/http(s) URL, same shape as /users/me — see profileImageUri().
  profile_picture?: string | null;
  last_location: { lat: number; lng: number; updated_at?: string | null } | null;
  roles: string[];
  joined_at: string;
  active_session: CircleMemberActiveSession | null;
  active_incident: CircleMemberActiveIncident | null;
  last_heartbeat: LastHeartbeat | null;
  escalation_level: number | null;
  contact_methods: string[];
}

export interface GeoFence {
  lat: number;
  lng: number;
  radius_m: number;
}

export interface HrRange {
  min_bpm: number;
  max_bpm: number;
}

export interface RoutineProfile {
  user_id: string;
  geo_fence: GeoFence | null;
  hr_range: HrRange | null;
  speed_threshold_mps: number | null;
  inactivity_threshold_m: number | null;
  confirmed_by_user: boolean;
  updated_at: string;
}

export interface MonitoringProfile {
  user_id: string;
  org_id: string;
  geo_fence: GeoFence | null;
  heart_rate: { min_bpm: number; max_bpm: number } | null;
  speed: { max_mps: number } | null;
  inactivity: { max_minutes: number } | null;
  battery: { min_pct: number } | null;
  confirmed_by_member: boolean;
  updated_at: string;
}

export interface CapabilityConfig {
  enabled: boolean;
  member_can_disable?: boolean;
  required?: boolean;
}

export interface CapabilityTemplate {
  create_circle?: CapabilityConfig;
  heart_rate?: CapabilityConfig;
  geo_fence?: CapabilityConfig;
  speed?: CapabilityConfig;
  inactivity?: CapabilityConfig;
  battery?: CapabilityConfig;
  audio_capture?: CapabilityConfig;
  voice_calls?: CapabilityConfig;
  ai_agent?: CapabilityConfig;
}

export interface OrgEntitlements {
  audio_capture_enabled: boolean;
  voice_calls_enabled: boolean;
  ai_agent_enabled: boolean;
}

export interface UserPreferences {
  theme?: 'dark' | 'light' | 'auto';
  language?: string;
  timezone?: string;
  sos_countdown_seconds?: number;
  panic_phrases?: string[];
}

export interface MemberPreferences {
  notification_enabled?: boolean;
  quiet_hours?: { start: string; end: string } | null;
  preferred_contact_method?: 'push' | 'sms' | 'call';
  check_in_reminder_enabled?: boolean;
  capabilities?: Record<string, boolean>;
}

export type AnomalyType = 'geo_fence_breach' | 'hr_high' | 'hr_low' | 'speed_anomaly';
export type AnomalySeverity = 'low' | 'medium' | 'high';
export type DismissReason = 'false_positive' | 'expected' | 'other';

export interface Anomaly {
  id: string;
  session_id: string;
  anomaly_type: AnomalyType;
  severity: AnomalySeverity;
  description: string;
  telemetry_data: Record<string, any>;
  detected_at: string;
  dismissed: boolean;
  dismissed_by: string | null;
  dismissed_at: string | null;
  dismiss_reason: DismissReason | null;
  incident_id: string | null;
}

