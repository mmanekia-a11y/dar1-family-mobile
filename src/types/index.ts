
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

