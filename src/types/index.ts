
export type IncidentCategory = 'MEDICAL' | 'FIRE' | 'SECURITY' | null;

export type AppState = 'IDLE' | 'RECORDING' | 'ANALYZING' | 'DISPATCHED' | 'MANUAL_INPUT' | 'TIMELINE' | 'MAP' | 'SOP' | 'SUMMARY';

export type EntryType = 'AI_ACTION' | 'AI_ADVICE' | 'HUMAN_MESSAGE' | 'MEDIA' | 'AUDIO' | 'USER_UPDATE';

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

export type UserRole = 'INITIATOR' | 'RESPONDER' | 'LONE_WORKER' | 'FACILITY_WORKER';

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

// ── Medical ID Types ────────────────────────────────────

export interface EmergencyContact {
  name: string;
  phone: string;
  relationship: string;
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

