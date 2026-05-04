import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    TextInput,
    StatusBar,
    Alert,
    Vibration,
    Linking,
    Modal,
    KeyboardAvoidingView,
    Platform,
    Keyboard,
    ActionSheetIOS,
    Image,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StackActions, usePreventRemove } from '@react-navigation/native';
import type { IncidentCategory, TimelineEntry, ResponderStatus } from '../types';
import { getSimulatedAIResponse } from '../utils/hardcodedAI';
import { getCurrentTimestamp, saveActiveIncidentScreen, clearActiveIncidentScreen } from '../utils/storage';
import { selectVideoFile, capturePhoto, selectImageFile } from '../utils/fileUpload';
import { audioRecorder } from '../utils/audioRecorder';
import RNFS from 'react-native-fs';
import { uploadAudio, uploadPhoto, uploadVideo } from '../utils/mediaApi';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { updateIncidentStatus, addTimelineEntry, addAIMessage, fetchTimeline, fetchIncidentDetail, workerCloseIncident } from '../utils/incidentApi';
import { classifyIncident } from '../utils/sosApi';
import {
    generateSuggestedReplies,
    extractIncidentContext,
    generateCategoryFollowUp,
    analyzeEmergencyText,
    type ConversationMessage,
    type IncidentContext,
} from '../utils/claudeService';
import { useIncidentWebSocket } from '../utils/useIncidentWebSocket';
import { startTranscriptSession, sendChunk, finalizeTranscriptSession } from '../utils/transcriptApi';
import type { TranscriptSession } from '../types';
import Geolocation from '@react-native-community/geolocation';
import Config from 'react-native-config';
import Voice from '@react-native-voice/voice';
import { safeVoiceStart, safeVoiceStop } from '../utils/voiceMutex';
import ResponderMessageBubble from '../components/ResponderMessageBubble';
import FeedbackButton from '../components/FeedbackButton';
import {
    postTelemetry,
    getActiveSessionId,
} from '../utils/monitoringService';
import { useWatchBridge } from '../utils/useWatchBridge';
import { logger } from '../utils/logger';
import { logEmergencyTriggered } from '../utils/analytics';


type RootStackParamList = {
    Idle: undefined;
    Timeline: {
        category: IncidentCategory;
        incidentId: string;
        incidentNumber: string;
        initialTimeline: TimelineEntry[];
        triggerSource?: 'immediate' | 'slider';
        fromScreen?: 'ShiftMode';
        locationOverride?: string;
        triggerContext?: { transcript?: string; safeScore: number };
    };
    Map: {
        category: IncidentCategory;
        incidentId: string;
        incidentNumber?: string;
        incidentLocation?: any;
    };
    SOP: {
        category: IncidentCategory;
        incidentId: string;
    };
    Summary: {
        incidentId: string;
        category: IncidentCategory;
        incidentData?: any;
    };
    Settings: undefined;
    IncidentHistory: undefined;
    LoneWorker: undefined;
    MedicalID: undefined;
    Login: undefined;
    ResponderDashboard: undefined;
    IncidentCloseout: {
        incidentId: string;
        category: IncidentCategory;
    };
};

type Props = NativeStackScreenProps<RootStackParamList, 'Timeline'>;

// ── Helpers ──────────────────────────────────────────────

const RESPONSE_STEPS = ['Alerted', 'Monitoring', 'Dispatched', 'Arrived'];
const RESPONSE_STEP_COUNT = 4; // Alerted, Monitoring, Dispatched, Arrived


function getSenderColor(sender?: string): string {
    if (!sender) return '#475569';
    if (sender.includes('DISPATCH') || sender.includes('OPERATOR')) return '#2563eb';
    if (sender.includes('AI') || sender.includes('MANTLE')) return '#6366f1';
    if (sender.includes('SYSTEM')) return '#64748b';
    return '#475569';
}

function getSenderIcon(sender?: string): string {
    if (!sender) return 'person';
    if (sender.includes('DISPATCH') || sender.includes('OPERATOR')) return 'headset-mic';
    if (sender.includes('AI') || sender.includes('MANTLE')) return 'smart-toy';
    if (sender.includes('RESPONDER')) return 'shield';
    return 'business';
}

// ── Helpers ───────────────────────────────────────────────

/** Returns true only if the ID looks like a real backend UUID (not a locally-generated INC- or SIM- id). */
const isBackendId = (id: string): boolean =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

// ── Intake Menu Data ─────────────────────────────────────
const INTAKE_PROBLEMS = [
    { title: "Clinical Consult", icon: "local-hospital", risk: "Low", msg: "Worker needs clinical guidance on patient condition, medication, wound care, or care plan deviation." },
    { title: "Medication Info", icon: "medication", risk: "Low", msg: "Unfamiliar medication in home, patient asking about dose change, potential interaction concern." },
    { title: "Care Plan Info", icon: "assignment", risk: "Low", msg: "Visit instructions are unclear, patient condition differs from plan, or plan may be outdated." },
    { title: "Language Barrier", icon: "translate", risk: "Low", msg: "Patient does not speak worker's language - or patient's family member speaks different language." },
    { title: "Patient Refusal", icon: "cancel", risk: "Low", msg: "Patient is refusing treatment, medication, or exam - potential APS/ethical issue." },
    { title: "Condition Change", icon: "monitor-heart", risk: "Low", msg: "Patient has new symptoms, wound looks different, vitals outside expected range - not life-threatening." },
    { title: "Equipment Error", icon: "build", risk: "Low", msg: "Medical device fails - IV pump, glucometer, nebulizer, hospital bed - at patient home." },
    { title: "Access Issue", icon: "vpn-key", risk: "Low", msg: "Worker cannot find patient's home, locked building, no access code, wrong address in schedule." },
    { title: "Stress / Burnout", icon: "psychology", risk: "Low", msg: "Worker flags emotional distress after a difficult visit - grief, trauma, compassion fatigue." },
    { title: "Charting Help", icon: "edit-note", risk: "Low", msg: "Worker needs help completing visit notes, unsure how to document a finding or refusal." },
    { title: "Elder Abuse Suspicion", icon: "warning-amber", risk: "Low", msg: "Worker suspects abuse, neglect, or financial exploitation - not an active emergency." },
    { title: "Missing Supply", icon: "inventory-2", risk: "Low", msg: "Worker arrives without critical supplies - dressing materials, PPE, gloves, sharps container." },
    { title: "Severe Weather", icon: "storm", risk: "Medium", msg: "Tornado warning, flash flood, hurricane evacuation while on visit." },
    { title: "Locked In", icon: "lock", risk: "Medium", msg: "Worker unable to leave - locked door, blocked by person or object." },
    { title: "Biohazard Exposure", icon: "bloodtype", risk: "Medium", msg: "Worker sustains accidental needlestick or exposure to bodily fluids, infectious material." },
    { title: "Missing Worker", icon: "person-search", risk: "Medium", msg: "Shift ends, no session close, worker unreachable — possible post-visit incident." },
    { title: "Family Conflict", icon: "groups", risk: "Medium", msg: "Family member becomes verbally abusive or shows pre-violence indicators - not yet physical." },
];

// ── Component ─────────────────────────────────────────────

export default function TimelineScreen({ route, navigation }: Props) {
    const { category, incidentId, initialTimeline, triggerSource, incidentNumber, fromScreen, locationOverride, triggerContext } = route.params;
    const { authState, updateStatus: updateAuthStatus } = useAuth();
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);
    const isResponder = authState.isAuthenticated && authState.role === 'RESPONDER';
    const isLoneWorker = authState.role === 'LONE_WORKER' || authState.role === 'INITIATOR';

    const [showIntakeMenu, setShowIntakeMenu] = useState(false);
    const [intakeSelectionMade, setIntakeSelectionMade] = useState(initialTimeline.length > 0 || triggerSource !== 'immediate');
    const [currentCategory, setCurrentCategory] = useState<IncidentCategory>(category);
    const awaitingCategorySelection = currentCategory === null;
    const [timeline, setTimeline] = useState<TimelineEntry[]>(initialTimeline);
    const [statusInput, setStatusInput] = useState('');
    const [isRecording, setIsRecording] = useState(false);
    const [playingEntryId, setPlayingEntryId] = useState<string | null>(null);
    const [acknowledgedAdvice, setAcknowledgedAdvice] = useState<Set<string>>(new Set());
    const [responderIncidentStatus, setResponderIncidentStatus] = useState<'EN_ROUTE' | 'ON_SCENE' | 'RESOLVED'>('EN_ROUTE');
    const [aiThinking, setAiThinking] = useState(false);
    const [isKeyboardVisible, setKeyboardVisible] = useState(false);
    const [liveTranscript, setLiveTranscript] = useState('');
    const [transcriptExpanded, setTranscriptExpanded] = useState(false);
    const voiceActiveRef = useRef(false);
    const startListeningRef = useRef<() => void>(() => {});

    // ── Edge AI state ──────────────────────────────────────
    const [suggestedReplies, setSuggestedReplies] = useState<string[]>([]);
    const [isLoadingReplies, setIsLoadingReplies] = useState(false);
    const [aiContext, setAiContext] = useState<IncidentContext | null>(null);

    const isResumingRef = useRef(
        isBackendId(incidentId) && !triggerSource && initialTimeline.length === 0
    );

    // ── Transcript session ─────────────────────────────────
    const transcriptSessionRef = useRef<TranscriptSession | null>(null);
    const lastPartialSentAtRef = useRef<number>(0);

    const closingRef = useRef(false);
    const [preventBack, setPreventBack] = useState(!isResponder);
    const aiDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastProcessedMsgRef = useRef<string | null>(null);
    const liveTranscriptRef = useRef<string>('');
    const transcriptTextScrollRef = useRef<ScrollView>(null);
    useEffect(() => {
        transcriptTextScrollRef.current?.scrollToEnd({ animated: false });
    }, [liveTranscript]);
    // Ref so onWsMessage (stable [] deps) can read the current awaiting state without recreating
    const awaitingCategoryRef = useRef(awaitingCategorySelection);
    useEffect(() => { awaitingCategoryRef.current = awaitingCategorySelection; }, [awaitingCategorySelection]);
    useEffect(() => { liveTranscriptRef.current = liveTranscript; }, [liveTranscript]);
    // Log emergency trigger once for new incidents (not resumes)
    useEffect(() => {
        if (triggerSource) {
            logEmergencyTriggered({
                category: currentCategory ?? 'generic',
                trigger_source: triggerSource,
                incident_id: incidentId,
            });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Apple Watch — push live incident state / false alarm ───
    const handleWatchCancelSOS = useCallback(async () => {
        await workerCloseIncident(incidentId).catch(() => {});
        clearActiveIncidentScreen();
        closingRef.current = true;
        setPreventBack(false);
        navigation.goBack();
    }, [incidentId, navigation]);

    const { sendIncidentUpdate } = useWatchBridge({ onCancelSOS: handleWatchCancelSOS });
    useEffect(() => {
        sendIncidentUpdate({
            status: responderIncidentStatus === 'RESOLVED' ? 'resolved' : 'active',
            incidentType: currentCategory ?? '',
            responderETA: responderIncidentStatus === 'EN_ROUTE' ? 'En route' :
                responderIncidentStatus === 'ON_SCENE' ? 'On scene' : '',
        });
    }, [responderIncidentStatus, currentCategory]);

    // Persist current screen so the app can resume here after a crash or battery death
    useEffect(() => {
        saveActiveIncidentScreen({
            screen: 'Timeline',
            params: { incidentId, incidentNumber: incidentNumber || incidentId, category: category || 'SECURITY' },
        });
    }, [incidentId, incidentNumber, category]);

    // Intercept back navigation to confirm + close the incident
    usePreventRemove(preventBack, ({ data }) => {
        Alert.alert(
            'Close Incident',
            'Going back will close this incident. Are you sure?',
            [
                { text: 'Stay', style: 'cancel' },
                {
                    text: 'Close Incident',
                    style: 'destructive',
                    onPress: async () => {
                        await workerCloseIncident(incidentId).catch(() => { });
                        clearActiveIncidentScreen();
                        closingRef.current = true;
                        setPreventBack(false);
                        // Defer dispatch so the re-render with preventBack:false completes first,
                        // otherwise the new dispatch would be intercepted again.
                        setTimeout(() => {
                            if (fromScreen === 'ShiftMode') {
                                navigation.dispatch(StackActions.pop(2));
                            } else {
                                navigation.dispatch(data.action);
                            }
                        }, 0);
                    },
                },
            ],
        );
    });

    useEffect(() => {
        const keyboardDidShowListener = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
            () => setKeyboardVisible(true)
        );
        const keyboardDidHideListener = Keyboard.addListener(
            Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
            () => setKeyboardVisible(false)
        );

        return () => {
            keyboardDidHideListener.remove();
            keyboardDidShowListener.remove();
        };
    }, []);


    // ── Debounced AI: suggested replies + context ─────────
    // Triggers on ANY new timeline entry — including AI_ADVICE from getSimulatedAIResponse —
    // so replies always reflect the latest state of the conversation.
    useEffect(() => {
        if (timeline.length === 0) return;
        // While waiting for the user to pick a category, keep the category selection pills
        if (awaitingCategorySelection) return;

        // Use the last entry of any type as the change key
        const lastId = timeline[timeline.length - 1].id;
        if (lastId === lastProcessedMsgRef.current) return;

        // Skip transient "Transcribing…" placeholders — wait for the real text
        const lastEntry = timeline[timeline.length - 1];
        if (lastEntry.type === 'AUDIO' && lastEntry.transcription === 'Transcribing…') return;

        // Don't generate replies after the lone-worker sends — wait for the next inbound message
        const isLastFromUser = lastEntry.sender === 'YOU' || lastEntry.sender === authState.responderProfile?.name;
        if (isLastFromUser) {
            setSuggestedReplies([]);
            return;
        }


        if (aiDebounceRef.current) clearTimeout(aiDebounceRef.current);
        aiDebounceRef.current = setTimeout(async () => {
            lastProcessedMsgRef.current = lastId;

            // Build conversation for Gemini from all entries with readable text
            const msgs: ConversationMessage[] = timeline
                .filter(e => e.content || e.transcription)
                .slice(-10)
                .map(e => ({
                    sender: e.sender ?? (e.type === 'AI_ADVICE' || e.type === 'AI_ACTION' ? 'SHIELD AI' : 'System'),
                    content: e.transcription ?? e.content,
                }));

            setIsLoadingReplies(true);
            const transcript = liveTranscriptRef.current;
            const [replies, context] = await Promise.all([
                generateSuggestedReplies(msgs, currentCategory, isResponder, transcript),
                extractIncidentContext(msgs, currentCategory, transcript),
            ]);
            setSuggestedReplies(replies);
            if (context) setAiContext(context);
            setIsLoadingReplies(false);
        }, 1200);

        return () => {
            if (aiDebounceRef.current) clearTimeout(aiDebounceRef.current);
        };
    }, [timeline]);

    const handleAttachment = () => {
        if (Platform.OS === 'ios') {
            ActionSheetIOS.showActionSheetWithOptions(
                {
                    options: ['Cancel', 'Take Photo', 'Take Video', 'Choose from Library'],
                    cancelButtonIndex: 0,
                },
                async (buttonIndex) => {
                    if (buttonIndex === 1) {
                        handlePhotoUpload();
                    } else if (buttonIndex === 2) {
                        handleVideoUpload();
                    } else if (buttonIndex === 3) {
                        try {
                            const file = await selectImageFile();
                            if (file) {
                                const newEntry: TimelineEntry = {
                                    id: Date.now().toString(),
                                    type: 'MEDIA',
                                    sender: 'YOU',
                                    timestamp: getCurrentTimestamp(),
                                    content: '',
                                    mediaUrl: file.url,
                                    attachmentName: file.name,
                                };
                                setTimeline(prev => [...prev, newEntry]);
                                uploadPhoto(incidentId, file.url).catch(() => { });
                            }
                        } catch (e) {
                            Alert.alert('Error', 'Could not open library');
                        }
                    }
                }
            );
        } else {
            Alert.alert('Attachment', 'Select an option', [
                { text: 'Take Photo', onPress: handlePhotoUpload },
                { text: 'Cancel', style: 'cancel' }
            ]);
        }
    };

    const timelineScrollRef = useRef<ScrollView>(null);
    const onWsMessage = useCallback((entry: TimelineEntry) => {
        const isAiEntry = entry.type === 'AI_ACTION' || entry.type === 'AI_ADVICE'
            || entry.sender === 'MANTLE AI';
        if (awaitingCategoryRef.current && isAiEntry) return;

        setTimeline(prev => {
            const isDuplicate = prev.some(e => e.id === entry.id) ||
                prev.some(e => !isBackendId(e.id) && e.content === entry.content && e.type === entry.type);
            return isDuplicate ? prev : [...prev, entry];
        });
    }, []);

    const onWsResolved = useCallback(() => {
        Vibration.vibrate([0, 200, 100, 200]);
        clearActiveIncidentScreen();
        closingRef.current = true;
        setPreventBack(false);
        setTimeout(() => {
            if (fromScreen === 'ShiftMode') {
                navigation.dispatch(StackActions.pop(2));
            } else {
                navigation.goBack();
            }
        }, 0);
        Alert.alert(
            'Incident Resolved',
            'This incident has been resolved via the Dashboard.',
            [{ text: 'OK' }],
            { cancelable: false }
        );
    }, [authState.role, navigation]);

    const latestLocationRef = useRef<{ lat: number; lng: number; accuracy: number | undefined } | null>(null);
    const sessionIdRef = useRef<string | null>(null);

    const { send: wsSend, responseStep } = useIncidentWebSocket({
        incidentId,
        onMessage: onWsMessage,
        onResolved: onWsResolved,
        latestLocation: latestLocationRef,
    });
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [incidentLocation, setIncidentLocation] = useState<{ latitude: number; longitude: number; address?: string } | null>(null);
    const [gpsAddress, setGpsAddress] = useState<string | null>(locationOverride ?? null);
    const gpsAddressFetchedRef = useRef(locationOverride != null);
    // Set when the backend has no stored location — the GPS watcher will fill it in on first fix
    const needsGpsFallbackRef = useRef(false);

    const handleRefresh = useCallback(async () => {
        if (!incidentId || !isBackendId(incidentId) || isRefreshing) return;
        setIsRefreshing(true);
        console.log('[Timeline] Manually refreshing messages...');
        try {
            const past = await fetchTimeline(incidentId, isResponder);
            if (past && past.length > 0) {
                setTimeline(past);
            }
        } catch (e) {
            console.warn('[Timeline] Refresh failed:', e);
        } finally {
            setIsRefreshing(false);
        }
    }, [incidentId, isRefreshing]);

    // Load past messages on mount
    useEffect(() => {
        if (!incidentId || !isBackendId(incidentId)) return;
        const loadPast = async () => {
            try {
                const past = await fetchTimeline(incidentId, isResponder);
                if (past && past.length > 0) {
                    setTimeline(prev => {
                        // Filter out backend AI entries while awaiting category selection
                        const filtered = awaitingCategoryRef.current
                            ? past.filter(p => p.type !== 'AI_ACTION' && p.type !== 'AI_ADVICE'
                                && p.sender !== 'MANTLE AI' && !p.sender?.includes('AI'))
                            : past;
                        const newEntries = [...prev];
                        let changed = false;
                        for (const p of filtered) {
                            if (!newEntries.some(e => e.id === p.id || (!isBackendId(e.id) && e.content === p.content && e.type === p.type))) {
                                newEntries.push(p);
                                changed = true;
                            }
                        }
                        if (changed) {
                            const finalEntries = [...filtered];
                            for (const existing of prev) {
                                if (!finalEntries.some(e => e.id === existing.id || (!isBackendId(existing.id) && e.content === existing.content && e.type === existing.type))) {
                                    finalEntries.push(existing);
                                }
                            }
                            return finalEntries;
                        }
                        return prev;
                    });
                }
            } catch (e) { console.warn('Failed to load past messages', e); }
        };
        loadPast();
    }, [incidentId]);

    // Fetch incident details to get location
    useEffect(() => {
        logger.info('[Timeline] Fetching incident details...');
        if (!incidentId || !isBackendId(incidentId)) {
            logger.warn('[Timeline] Invalid incident ID');
            return;
        }
        fetchIncidentDetail(incidentId).then(detail => {
            // Because apiRequest unwraps the successResponse (returns the .data property),
            // the response could be the incident object directly, or an object with an 'incident' nested property depending on how the backend route is structured.
            const incident = detail?.incident || detail;
            const loc = incident?.location;
            // console.log('[Timeline] Incident details fetched, location:', loc);
            if (loc?.lat != null && loc?.lng != null) {
                setIncidentLocation({
                    latitude: loc.lat,
                    longitude: loc.lng,
                    address: loc.address,
                });
                // If the backend has no address, reverse-geocode immediately using the
                // stored coordinates rather than waiting for the GPS watcher to fire.
                if (!loc.address && !gpsAddressFetchedRef.current) {
                    gpsAddressFetchedRef.current = true;
                    fetch(
                        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${loc.lat},${loc.lng}&key=${Config.GOOGLE_MAPS_API_KEY}`
                    )
                        .then(r => r.json())
                        .then(data => {
                            if (data.status === 'OK' && data.results?.[0]) {
                                const label = data.results[0].formatted_address
                                    .split(',').slice(0, 2).join(',').trim();
                                if (label) setGpsAddress(label);
                            }
                        })
                        .catch(() => { });
                }
            } else if (latestLocationRef.current) {
                // GPS already has a fix — use it immediately.
                const { lat, lng } = latestLocationRef.current;
                console.log('[Timeline] Incident has no stored location, using current GPS:', lat, lng);
                setIncidentLocation({ latitude: lat, longitude: lng });
            } else {
                // GPS hasn't gotten a fix yet — flag it so the watcher fills this in.
                console.log('[Timeline] Incident has no stored location, waiting for first GPS fix');
                needsGpsFallbackRef.current = true;
            }
        }).catch(() => { });
    }, [incidentId]);

    useEffect(() => {
        const watchId = Geolocation.watchPosition(
            async (position) => {
                const { latitude, longitude } = position.coords;
                latestLocationRef.current = { lat: latitude, lng: longitude, accuracy: position.coords.accuracy };
                wsSend({ type: 'location', lat: latitude, lng: longitude, accuracy_m: position.coords.accuracy });
                // Fill in incident location if the backend had no stored location and GPS just got its first fix
                if (needsGpsFallbackRef.current) {
                    needsGpsFallbackRef.current = false;
                    console.log('[Timeline] GPS fallback: setting incident location from first fix:', latitude, longitude);
                    setIncidentLocation({ latitude, longitude });
                }
                const sid = sessionIdRef.current || await getActiveSessionId();
                if (sid) postTelemetry(sid, 'location', { lat: latitude, lng: longitude });
                // Reverse geocode once to show a partial address on the map button
                if (!gpsAddressFetchedRef.current && (!incidentLocation || !incidentLocation.address)) {
                    gpsAddressFetchedRef.current = true;
                    try {
                        const res = await fetch(
                            `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${Config.GOOGLE_MAPS_API_KEY}`
                        );
                        const data = await res.json();
                        if (data.status === 'OK' && data.results?.length > 0) {
                            const label = data.results[0].formatted_address.split(',').slice(0, 2).join(',').trim();
                            if (label) setGpsAddress(label);
                        }
                    } catch { /* silently ignore — button falls back to 'View Map' */ }
                }
            },
            (error) => console.log('[Location] Error:', error.message),
            { enableHighAccuracy: true, distanceFilter: 10, interval: 5000, fastestInterval: 2000 }
        );
        return () => Geolocation.clearWatch(watchId);
    }, []);

    // WebSocket is managed by useIncidentWebSocket hook above

    // ── Continuous live transcription ─────────────────────
    useEffect(() => {
        voiceActiveRef.current = true;

        const startListening = async () => {
            if (!voiceActiveRef.current) return;
            try {
                await safeVoiceStart('en-US');
            } catch { /* ignore */ }
        };

        // Expose so other handlers (e.g. after recording stops) can restart listening
        startListeningRef.current = startListening;

        Voice.onSpeechPartialResults = (e) => {
            const cumulative = e.value?.[0] ?? '';
            setLiveTranscript(cumulative);
            // Throttle to ~400ms — commander gets live updates without flooding the connection.
            const now = Date.now();
            if (now - lastPartialSentAtRef.current < 400) return;
            lastPartialSentAtRef.current = now;
            const session = transcriptSessionRef.current;
            if (!session) return;
            // If the recognizer restarted (Voice.start() resets to ""), the new cumulative
            // won't start with committedText. Reset the cursor so we don't slice into "".
            const base = cumulative.startsWith(session.committedText) ? session.committedText : '';
            if (base !== session.committedText) {
                transcriptSessionRef.current = { ...session, committedText: '' };
            }
            const delta = cumulative.slice(base.length).trim();
            if (!delta) return;
            sendChunk(session.incidentId, session.sessionId, delta, session.chunkIndex, now - session.startedAt)
                .catch(() => {});
        };
        Voice.onSpeechResults = (e) => {
            const cumulative = e.value?.[0] ?? '';
            setLiveTranscript(cumulative);
            // Always read the latest session state — partial handler may have reset committedText.
            const session = transcriptSessionRef.current;
            if (!session) return;
            const base = cumulative.startsWith(session.committedText) ? session.committedText : '';
            const delta = cumulative.slice(base.length).trim();
            if (!delta) return;
            sendChunk(session.incidentId, session.sessionId, delta, session.chunkIndex, Date.now() - session.startedAt)
                .catch(() => {});
            // Advance cursor and chunkIndex — next utterance gets a fresh slot.
            transcriptSessionRef.current = { ...session, committedText: cumulative, chunkIndex: session.chunkIndex + 1 };
        };
        Voice.onSpeechEnd = () => {
            if (voiceActiveRef.current) {
                setTimeout(startListening, 300);
            }
        };
        Voice.onSpeechError = () => {
            if (voiceActiveRef.current) {
                setTimeout(startListening, 1000);
            }
        };
        Voice.onSpeechVolumeChanged = () => { };

        startListening();

        return () => {
            voiceActiveRef.current = false;
            safeVoiceStop().catch(() => { });
        };
    }, []);

    // Auto-scroll
    useEffect(() => {
        setTimeout(() => {
            timelineScrollRef.current?.scrollToEnd({ animated: true });
        }, 100);
    }, [timeline]);

    const handleResponderStatusUpdate = useCallback(async (newStatus: 'EN_ROUTE' | 'ON_SCENE' | 'RESOLVED') => {
        setResponderIncidentStatus(newStatus);
        Vibration.vibrate(50);
        if (newStatus === 'RESOLVED') {
            await updateAuthStatus('AVAILABLE' as ResponderStatus);
        } else {
            await updateAuthStatus(newStatus as ResponderStatus);
        }
        if (incidentId) {
            const statusMap: Record<string, string> = { 'EN_ROUTE': 'DISPATCHED', 'ON_SCENE': 'ACTIVE', 'RESOLVED': 'RESOLVED' };
            await updateIncidentStatus(incidentId, statusMap[newStatus] || newStatus);
        }
        const statusEntry: TimelineEntry = {
            id: `status-${Date.now()}`,
            type: 'HUMAN_MESSAGE',
            sender: `RESPONDER (${authState.responderProfile?.name || 'You'})`,
            timestamp: getCurrentTimestamp(),
            content: `Status updated to ${newStatus.replace('_', ' ')}`,
        };
        setTimeline(prev => [...prev, statusEntry]);
    }, [updateAuthStatus, authState.responderProfile, incidentId]);

    useEffect(() => {
        if (isResumingRef.current) return;

        let cancelled = false;

        const showSelectionPrompt = () => {
            if (cancelled) return;
            const selectionEntry: TimelineEntry = {
                id: `ai-select-${Date.now()}`,
                type: 'AI_ADVICE',
                badge: 'ADVICE',
                timestamp: getCurrentTimestamp(),
                content: 'Please provide category selection for optimized response.',
            };
            setTimeline(prev => [...prev, selectionEntry]);
            setSuggestedReplies(['Medical Emergency', 'Fire & Smoke', 'Security Threat', 'Other']);
            setAiThinking(false);
        };

        const run = async () => {
            await new Promise<void>(resolve => setTimeout(resolve, 1500));
            if (cancelled) return;

            // ── ShiftMode: attempt AI auto-classification ──
            if (fromScreen === 'ShiftMode') {
                const transcript = triggerContext?.transcript;
                if (transcript && transcript.trim().length > 8) {
                    setAiThinking(true);
                    try {
                        const result = await analyzeEmergencyText(transcript);
                        if (cancelled) return;
                        const cat = result.category; // 'MEDICAL' | 'FIRE' | 'SECURITY'
                        if (!cat) { showSelectionPrompt(); return; }
                        setCurrentCategory(cat);
                        setIntakeSelectionMade(true);

                        const classMsg = `Shield AI classified this as a ${cat.toLowerCase()} incident based on voice context (safety score: ${triggerContext?.safeScore ?? '?'}/100).`;
                        const classEntry: TimelineEntry = {
                            id: `ai-classify-${Date.now()}`,
                            type: 'AI_ACTION',
                            badge: 'ACTION',
                            timestamp: getCurrentTimestamp(),
                            content: classMsg,
                        };
                        setTimeline(prev => [...prev, classEntry]);
                        addAIMessage(incidentId, classMsg, 'ai_action').catch(() => {});

                        classifyIncident(incidentId, {
                            clientClassification: cat === 'MEDICAL' ? 'medical' : cat === 'FIRE' ? 'fire' : 'workplace_violence',
                            audioTranscript: transcript,
                            currentRiskScore: triggerContext?.safeScore,
                        }).catch(() => {});

                        const followUp = await generateCategoryFollowUp(cat);
                        if (cancelled) return;
                        const questionEntry: TimelineEntry = {
                            id: `ai-followup-${Date.now()}`,
                            type: 'AI_ADVICE',
                            badge: 'ADVICE',
                            timestamp: getCurrentTimestamp(),
                            content: followUp.question,
                        };
                        setTimeline(prev => [...prev, questionEntry]);
                        addAIMessage(incidentId, followUp.question, 'ai_advice').catch(() => {});
                        setSuggestedReplies(followUp.replies);
                    } catch {
                        showSelectionPrompt();
                    } finally {
                        if (!cancelled) setAiThinking(false);
                    }
                } else {
                    // Not enough voice context — ask commander to select
                    showSelectionPrompt();
                }
                return;
            }

            // ── Normal flow (LoneWorker / all other screens) ──
            if (category === null) {
                showSelectionPrompt();
            } else {
                setAiThinking(true);
                const aiResponse = getSimulatedAIResponse(category, authState.role as 'INITIATOR' | 'RESPONDER');
                const advices = aiResponse.advice.length > 0 ? aiResponse.advice : ['Remain calm, help is on the way.'];
                advices.forEach((advice, i) => {
                    setTimeout(() => {
                        if (cancelled) return;
                        const adviceEntry: TimelineEntry = {
                            id: `ai-advice-${Date.now()}-${i}`,
                            type: 'AI_ADVICE',
                            badge: 'ADVICE',
                            timestamp: getCurrentTimestamp(),
                            content: advice,
                        };
                        setTimeline(prev => [...prev, adviceEntry]);
                        addAIMessage(incidentId, advice, 'ai_advice').catch(() => { });
                        if (i === advices.length - 1 && !cancelled) setAiThinking(false);
                    }, i * 800);
                });
            }
        };

        run().catch(() => {});
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [category, initialTimeline]);

    const sendMessage = useCallback(async (content: string, customSender?: string) => {
        const sender = customSender || (isResponder
            ? `RESPONDER (${authState.responderProfile?.name || 'You'})`
            : 'YOU');

        const newEntry: TimelineEntry = {
            id: Date.now().toString(),
            type: 'HUMAN_MESSAGE',
            sender,
            timestamp: getCurrentTimestamp(),
            content,
        };
        setTimeline(prev => [...prev, newEntry]);
        setIntakeSelectionMade(true);

        // ← Derive sender_type from role — never let it default to undefined
        const senderType = isResponder ? 'responder' : 'initiator';

        try {
            await addTimelineEntry(incidentId, content, 'text', senderType);
        } catch (err) {
            console.log('Failed to post message to API', err);
        }
        wsSend({ type: 'message.new', content, sender_type: senderType });
    }, [isResponder, authState.responderProfile, authState.role, incidentId]);


    const handleCategoryConfirm = useCallback(async (cat: 'MEDICAL' | 'FIRE' | 'SECURITY') => {
        const label = cat === 'MEDICAL' ? 'Medical Emergency' : cat === 'FIRE' ? 'Fire & Smoke Emergency' : 'Security Threat';
        // Send the user's selection as a message
        sendMessage(label, 'YOU');
        // Immediately update category state so the guard in the debounced effect lifts
        setCurrentCategory(cat);
        // Classify the incident on the backend (assigns SOP + starts AI agent)
        classifyIncident(incidentId, {
            clientClassification: cat === 'MEDICAL' ? 'medical' : cat === 'FIRE' ? 'fire' : 'workplace_violence',
            audioTranscript: liveTranscript || undefined,
        }).catch(() => { });
        // Generate a SOP-based follow-up question + reply options using AI
        setIsLoadingReplies(true);
        try {
            const followUp = await generateCategoryFollowUp(cat);
            // Add the AI's triage question to the timeline
            const questionEntry: TimelineEntry = {
                id: `ai-followup-${Date.now()}`,
                type: 'AI_ADVICE',
                badge: 'ADVICE',
                timestamp: getCurrentTimestamp(),
                content: followUp.question,
            };
            setTimeline(prev => [...prev, questionEntry]);
            addAIMessage(incidentId, followUp.question, 'ai_advice').catch(() => { });
            setSuggestedReplies(followUp.replies);
        } catch {
            setSuggestedReplies(isResponder
                ? ['Help is on the way', 'ETA 5 minutes', 'Are you safe?']
                : ["I'm safe", 'Need more help', 'Call 911']);
        } finally {
            setIsLoadingReplies(false);
        }
    }, [incidentId, isResponder, sendMessage]);

    const handleStatusUpdate = useCallback(() => {
        if (!statusInput.trim()) return;
        sendMessage(statusInput);
        setStatusInput('');
        setSuggestedReplies([]);
    }, [statusInput, sendMessage]);

    // Auto-start transcript session when the incident screen opens, finalize on close
    useEffect(() => {
        if (!isBackendId(incidentId)) return;
        startTranscriptSession(incidentId)
            .then(sid => {
                transcriptSessionRef.current = {
                    incidentId,
                    sessionId: sid,
                    startedAt: Date.now(),
                    chunkIndex: 0,
                    committedText: '',
                };
            })
            .catch(() => {}); // non-fatal — chunks simply won't be sent

        return () => {
            const session = transcriptSessionRef.current;
            transcriptSessionRef.current = null;
            if (session && session.chunkIndex > 0) {
                finalizeTranscriptSession(session.incidentId, session.sessionId).catch(() => {});
            }
        };
    }, [incidentId]);

    const handleVoicePressIn = useCallback(async () => {
        if (isRecording) return;
        // Guard: the chunked background session recorder (from ShiftMode) uses the same
        // audio device. If it's active, single-shot voice notes can't run simultaneously.
        if (audioRecorder.isRecording()) {
            Alert.alert(
                'Mic In Use',
                'The background safety session is currently using the microphone. Voice notes are unavailable while a monitoring session is active.',
            );
            return;
        }
        try {
            await audioRecorder.startRecording();
            setIsRecording(true);
            Vibration.vibrate(30);
        } catch (error: any) {
            Alert.alert('Microphone Error', error.message || 'Failed to start recording. Check microphone permissions.');
        }
    }, [isRecording]);

    const handleVoicePressOut = useCallback(async () => {
        if (!isRecording) return;
        try {
            const result = await audioRecorder.stopRecording();
            setIsRecording(false);
            Vibration.vibrate(20);
            // Restart Voice transcription — the recorder held the mic exclusively,
            // so Voice was interrupted. Give the audio session ~300ms to reset first.
            setTimeout(() => {
                startListeningRef.current();
            }, 300);
            // Discard very short recordings (< 0.5s — accidental taps)
            if (!result.audioUrl || result.audioUrl === '') {
                return;
            }
            const entryId = Date.now().toString();
            const newEntry: TimelineEntry = {
                id: entryId,
                type: 'AUDIO',
                sender: 'YOU',
                timestamp: getCurrentTimestamp(),
                content: 'Voice note',
                audioDuration: result.duration > 0 ? result.duration.toString() : '—',
                mediaUrl: result.audioUrl,
            };
            setTimeline(prev => [...prev, newEntry]);
            // Upload but keep the local file — it stays in the app's cache dir
            // and can be cleaned up when the user leaves the screen. This allows
            // tap-to-play on the audio bubble without needing a backend URL.
            uploadAudio(incidentId, result.audioUrl).catch(() => { });
        } catch {
            setIsRecording(false);
            Alert.alert('Error', 'Failed to stop recording');
        }
    }, [isRecording, incidentId]);

    const handlePhotoUpload = useCallback(async () => {
        try {
            const file = await capturePhoto();
            if (file) {
                const newEntry: TimelineEntry = {
                    id: Date.now().toString(),
                    type: 'MEDIA',
                    sender: 'YOU',
                    timestamp: getCurrentTimestamp(),
                    content: '',
                    mediaUrl: file.url,
                    attachmentName: file.name,
                };
                setTimeline(prev => [...prev, newEntry]);
                uploadPhoto(incidentId, file.url).catch(() => { });
            }
        } catch (error: any) {
            Alert.alert('Error', error.message || 'Failed to capture photo');
        }
    }, [incidentId]);

    const handleVideoUpload = useCallback(async () => {
        try {
            const file = await selectVideoFile();
            if (file) {
                const newEntry: TimelineEntry = {
                    id: Date.now().toString(),
                    type: 'MEDIA',
                    sender: 'YOU',
                    timestamp: getCurrentTimestamp(),
                    content: '',
                    mediaUrl: file.url,
                    attachmentName: file.name,
                };
                setTimeline(prev => [...prev, newEntry]);
                uploadVideo(incidentId, file.url).catch(() => { });
            }
        } catch (error: any) {
            Alert.alert('Error', error.message || 'Failed to upload video');
        }
    }, [incidentId]);

    const handlePlayAudio = useCallback(async (entry: TimelineEntry) => {
        if (playingEntryId === entry.id) {
            await audioRecorder.stopPlayback();
            setPlayingEntryId(null);
            // Restart transcription after manual stop
            setTimeout(() => startListeningRef.current(), 300);
            return;
        }
        if (playingEntryId) {
            await audioRecorder.stopPlayback();
        }
        if (!entry.mediaUrl) {
            Alert.alert('Not Available', 'This recording is no longer available on this device.');
            return;
        }
        try {
            // Stop Voice so it isn't holding the audio session
            await safeVoiceStop();
            setPlayingEntryId(entry.id);
            await audioRecorder.startPlayback(entry.mediaUrl, () => {
                setPlayingEntryId(null);
                // Resume transcription once playback ends naturally
                setTimeout(() => startListeningRef.current(), 300);
            });
        } catch (e: any) {
            setPlayingEntryId(null);
            // Resume transcription even if playback failed
            setTimeout(() => startListeningRef.current(), 300);
            Alert.alert('Playback Error', e?.message || 'Could not play this audio.');
        }
    }, [playingEntryId]);
    const handleAcknowledgeAdvice = useCallback((entryId: string) => {
        setAcknowledgedAdvice(prev => new Set([...prev, entryId]));
    }, []);

    const handleIgnoreAdvice = useCallback((entryId: string) => {
        setTimeline(prev => prev.filter(entry => entry.id !== entryId));
    }, []);

    const handleSelectIntake = useCallback((problem: typeof INTAKE_PROBLEMS[0]) => {
        setShowIntakeMenu(false);
        setIntakeSelectionMade(true);
        sendMessage(`${problem.title} - ${problem.msg}`, 'YOU');
    }, [sendMessage]);

    const categoryColor = currentCategory === 'MEDICAL' ? '#ef4444' : currentCategory === 'FIRE' ? '#f97316' : '#3b82f6';

    // ── Render ────────────────────────────────────────────

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <StatusBar barStyle={colors.statusBar} />

            {/* ── Intake Overlay ── */}
            <Modal visible={showIntakeMenu} animationType="slide" presentationStyle="pageSheet">
                <View style={styles.intakeContainer}>
                    <View style={styles.intakeHeader}>
                        <Text style={styles.intakeTitle}>What is the primary issue?</Text>
                        <Text style={styles.intakeSub}>Select the closest match below to receive immediate assistance. (911 will not be dialed automatically).</Text>
                    </View>
                    <ScrollView contentContainerStyle={styles.intakeScroll}>
                        {INTAKE_PROBLEMS.map((prob, idx) => (
                            <TouchableOpacity key={idx} style={styles.intakeCard} onPress={() => handleSelectIntake(prob)}>
                                <Icon name={prob.icon} size={32} color={prob.risk === 'Medium' ? '#f59e0b' : '#3b82f6'} style={{ marginBottom: 12 }} />
                                <Text style={styles.intakeCardTitle} numberOfLines={2}>{prob.title}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                    <TouchableOpacity style={styles.intakeCancelBtn} onPress={() => setShowIntakeMenu(false)}>
                        <Text style={styles.intakeCancelText}>Skip / Other Issue</Text>
                    </TouchableOpacity>
                </View>
            </Modal>

            {/* ── Header ── */}
            {!isKeyboardVisible && (
                <View style={styles.header}>
                    {/* Row 1: Back | Live Status | wifi */}
                    <View style={styles.headerRow1}>
                        <TouchableOpacity onPress={() => navigation.goBack()}>
                            <Icon name="arrow-back-ios" size={20} color={colors.isDark ? '#f8fafc' : '#1e293b'} style={{ margin: 4 }} />
                        </TouchableOpacity>
                        <View style={styles.headerRow1Center}>
                            <Text style={styles.statusLiveLabel}>EMERGENCY STATUS</Text>
                            <View style={styles.statusDotRow}>
                                <View style={[styles.statusLiveDot, { backgroundColor: isResponder ? '#f59e0b' : '#ef4444' }]} />
                                <Text style={[styles.statusLiveValue, { color: isResponder ? '#f59e0b' : '#f87171' }]}>
                                    {isResponder
                                        ? responderIncidentStatus.replace('_', ' ')
                                        : RESPONSE_STEPS[responseStep]?.toUpperCase() || 'MONITORING'}
                                </Text>
                            </View>
                        </View>
                        <FeedbackButton screenName="Timeline" />
                    </View>

                    {/* Row 2: Incident Number */}
                    <Text style={styles.incidentId}>#{incidentNumber}</Text>

                    {/* Row 3: Map action */}
                    <TouchableOpacity
                        style={styles.mapOpenBtn}
                        onPress={() => navigation.navigate('Map', { category: currentCategory, incidentId, incidentNumber, incidentLocation: incidentLocation ? { ...incidentLocation, address: incidentLocation.address || gpsAddress || undefined } : undefined })}
                        activeOpacity={0.75}
                    >
                        <Icon name="map" size={15} color="#60a5fa" />
                        <Text style={styles.mapOpenBtnText} numberOfLines={1}>
                            {incidentLocation?.address || gpsAddress || 'View Map'}
                        </Text>
                        <Icon name="open-in-new" size={13} color="#60a5fa" />
                    </TouchableOpacity>

                    {/* Row 4: Sensor status */}
                    <View style={styles.sensorRow}>
                        <View style={[styles.sensorPill, (isRecording || liveTranscript.trim().length > 0) && styles.sensorPillActive]}>
                            <Icon name="mic" size={10} color={(isRecording || liveTranscript.trim().length > 0) ? '#10b981' : '#64748b'} />
                            <Text style={[styles.sensorPillText, (isRecording || liveTranscript.trim().length > 0) && { color: '#10b981' }]}>
                                {liveTranscript.trim().length > 0 ? 'AUDIO' : 'AUDIO'}
                            </Text>
                            <View style={[styles.sensorDot, (isRecording || liveTranscript.trim().length > 0) && { backgroundColor: '#10b981' }]} />
                        </View>
                        <View style={[styles.sensorPill, styles.sensorPillActive]}>
                            <Icon name="gps-fixed" size={10} color="#10b981" />
                            <Text style={[styles.sensorPillText, { color: '#10b981' }]}>GPS</Text>
                            <View style={[styles.sensorDot, { backgroundColor: '#10b981' }]} />
                        </View>
                    </View>
                </View>
            )}

            {/* ── Timeline ── */}
            <ScrollView ref={timelineScrollRef} style={styles.timeline}>
                {timeline.map((entry, idx) => {
                    const isOwn = entry.sender === 'YOU' || entry.sender === `${authState.responderProfile?.name}`;
                    const isLast = idx === timeline.length - 1;

                    return (
                        <View key={entry.id} style={styles.timelineEntry}>

                            {/* ── AI / System / MC messages ── */}
                            {(entry.type === 'AI_ACTION' || entry.type === 'AI_ADVICE') && (
                                <View style={styles.otherMessageRow}>
                                    <View style={[styles.avatarIcon, { backgroundColor: colors.isDark ? '#1e3a8a' : '#dbeafe' }]}>
                                        <Icon name="auto-awesome" size={14} color={colors.accent} />
                                    </View>
                                    <View style={[styles.otherBubble, styles.aiBubble]}>
                                        <Text style={styles.otherSenderLabel}>{'● SHIELD AI'}</Text>
                                        <Text style={styles.otherBubbleText}>{entry.content}</Text>
                                        <Text style={styles.otherBubbleTime}>{entry.timestamp}</Text>
                                    </View>
                                </View>
                            )}

                            {/* ── Human messages ── */}
                            {entry.type === 'HUMAN_MESSAGE' && (() => {
                                if (entry.sender?.startsWith('RESPONDER')) {
                                    return (
                                        <ResponderMessageBubble
                                            name={entry.sender.replace('RESPONDER (', '').replace(')', '')}
                                            role="Responder"
                                            message={entry.content}
                                            timestamp={entry.timestamp}
                                        />
                                    );
                                }
                                if (isOwn) {
                                    return (
                                        <View style={styles.ownMessageRow}>
                                            <View style={styles.ownBubble}>
                                                <Text style={styles.ownBubbleText}>{entry.content}</Text>
                                                <Text style={styles.ownBubbleTime}>{entry.timestamp}</Text>
                                            </View>
                                        </View>
                                    );
                                }
                                // MC / Dispatch / Other
                                const isMC = entry.sender?.includes('CENTER') || entry.sender?.includes('DISPATCH') || entry.sender?.includes('OPERATOR');
                                return (
                                    <View style={styles.otherMessageRow}>
                                        <View style={[styles.avatarIcon, { backgroundColor: isMC ? colors.borderStrong : getSenderColor(entry.sender) }]}>
                                            {isMC ? (
                                                <Text style={styles.avatarText}>MC</Text>
                                            ) : (
                                                <Icon name={getSenderIcon(entry.sender)} size={13} color="#fff" />
                                            )}
                                        </View>
                                        <View style={styles.otherBubble}>
                                            <Text style={styles.otherSenderLabel}>{isMC ? '● MONITORING CENTER' : entry.sender}</Text>
                                            <Text style={styles.otherBubbleText}>{entry.content}</Text>
                                            <Text style={styles.otherBubbleTime}>{entry.timestamp}</Text>
                                        </View>
                                    </View>
                                );
                            })()}

                            {/* ── Media (photo/video) ── */}
                            {entry.type === 'MEDIA' && (
                                <View style={styles.ownMessageRow}>
                                    <View style={styles.ownBubble}>
                                        {entry.attachmentName?.match(/\.(mp4|mov|avi|mkv)$/i) ? (
                                            <View style={styles.videoPlaceholder}>
                                                <Icon name="videocam" size={32} color="#60a5fa" />
                                                <Text style={styles.videoPlaceholderText} numberOfLines={1}>
                                                    {entry.attachmentName}
                                                </Text>
                                            </View>
                                        ) : (
                                            <Image
                                                source={{ uri: entry.mediaUrl }}
                                                style={styles.mediaImage}
                                                resizeMode="cover"
                                            />
                                        )}
                                        <Text style={styles.ownBubbleTime}>{entry.timestamp}</Text>
                                    </View>
                                </View>
                            )}

                            {/* ── Audio ── */}
                            {entry.type === 'AUDIO' && (
                                <View style={styles.audioEntry}>
                                    <TouchableOpacity
                                        style={styles.audioIcon}
                                        onPress={() => handlePlayAudio(entry)}
                                        activeOpacity={0.75}
                                    >
                                        <Icon
                                            name={playingEntryId === entry.id ? 'stop' : 'play-arrow'}
                                            size={20}
                                            color={colors.accent}
                                        />
                                    </TouchableOpacity>
                                    <View style={styles.audioContent}>
                                        <Text style={styles.audioText}>
                                            Voice Note{entry.audioDuration && entry.audioDuration !== '—' ? ` • ${entry.audioDuration}s` : ''}
                                        </Text>
                                        <Text style={styles.timestamp}>{entry.timestamp}</Text>
                                        {entry.transcription && (
                                            <View style={styles.transcriptionBlock}>
                                                <Icon name="subtitles" size={11} color="#64748b" />
                                                <Text style={styles.transcriptionText}>{entry.transcription}</Text>
                                            </View>
                                        )}
                                    </View>
                                    {playingEntryId === entry.id && (
                                        <View style={styles.playingIndicator}>
                                            <View style={[styles.playingBar, { height: 10 }]} />
                                            <View style={[styles.playingBar, { height: 16 }]} />
                                            <View style={[styles.playingBar, { height: 8 }]} />
                                        </View>
                                    )}
                                </View>
                            )}

                            {/* ── Audio Transcript (finalized session) ── */}
                            {entry.type === 'AUDIO_TRANSCRIPT' && (
                                <View style={styles.ownMessageRow}>
                                    <View style={styles.ownBubble}>
                                        <View style={styles.liveTranscriptHeader}>
                                            <Icon name="record-voice-over" size={12} color="rgba(255,255,255,0.7)" />
                                            <Text style={[styles.liveTranscriptLabel, { color: 'rgba(255,255,255,0.7)' }]}>TRANSCRIPT</Text>
                                        </View>
                                        <Text style={styles.ownBubbleText}>{entry.content}</Text>
                                        <Text style={styles.ownBubbleTime}>{entry.timestamp}</Text>
                                    </View>
                                </View>
                            )}

                            {/* Suggested replies moved below timeline */}

                        </View>
                    );
                })}

                {/* ── Live transcript ── */}
                {liveTranscript.trim().length > 0 && (
                    <View style={[styles.ownMessageRow, { marginBottom: 14 }]}>
                        <TouchableOpacity
                            style={[styles.ownBubble, styles.liveTranscriptBubble]}
                            onPress={() => setTranscriptExpanded(!transcriptExpanded)}
                            activeOpacity={0.8}
                        >
                            <View style={styles.liveTranscriptHeader}>
                                <Icon name="mic" size={12} color="#ef4444" />
                                <Text style={styles.liveTranscriptLabel}>LISTENING...</Text>
                            </View>
                            <ScrollView
                                ref={transcriptTextScrollRef}
                                style={[liveTranscript.split('\n').length > 1 || liveTranscript.length > 40 ? { maxHeight: 40 } : { maxHeight: 20 }]}
                                scrollEnabled={false}
                                showsVerticalScrollIndicator={false}
                            >
                                <Text style={styles.liveTranscriptText}>
                                    {liveTranscript}
                                </Text>
                            </ScrollView>
                        </TouchableOpacity>
                    </View>
                )}

                {/* ── Suggested Replies (below timeline & transcript) ── */}
                {(suggestedReplies.length > 0 || isLoadingReplies) && (
                    <View style={[styles.suggestedRepliesWrap, { marginBottom: 14 }]}>
                        <View style={styles.suggestedHeader}>
                            <Text style={styles.suggestedLabel}>
                                {awaitingCategorySelection ? 'SELECT EMERGENCY TYPE' : 'SUGGESTED REPLIES'}
                            </Text>
                            {isLoadingReplies && (
                                <View style={styles.aiThinkingPill}>
                                    <Icon name="auto-awesome" size={10} color="#6366f1" />
                                    <Text style={styles.aiThinkingText}>AI updating…</Text>
                                </View>
                            )}
                        </View>
                        <View style={styles.suggestedPillsRow}>
                            {suggestedReplies.map((reply: string, i: number) => {
                                const isMedical = reply === 'Medical Emergency';
                                const isFire = reply === 'Fire & Smoke';
                                const isSecurity = reply === 'Security Threat';
                                const isCategoryPill = awaitingCategorySelection && (isMedical || isFire || isSecurity);
                                const categoryPillColor = isMedical ? '#ef4444' : isFire ? '#f97316' : '#3b82f6';
                                return (
                                    <TouchableOpacity
                                        key={i}
                                        style={[
                                            styles.suggestedPill,
                                            isCategoryPill && { backgroundColor: categoryPillColor, borderColor: categoryPillColor },
                                            !isCategoryPill && reply.toLowerCase().includes('911') && styles.suggestedPillDanger,
                                        ]}
                                        onPress={() => {
                                            Vibration.vibrate(30);
                                            setSuggestedReplies([]);
                                            if (isMedical) { handleCategoryConfirm('MEDICAL'); }
                                            else if (isFire) { handleCategoryConfirm('FIRE'); }
                                            else if (isSecurity) { handleCategoryConfirm('SECURITY'); }
                                            else { sendMessage(reply, 'YOU'); }
                                        }}
                                    >
                                        <Text style={[
                                            styles.suggestedPillText,
                                            isCategoryPill && { color: '#fff', fontWeight: '700' },
                                            !isCategoryPill && reply.toLowerCase().includes('911') && styles.suggestedPillTextDanger,
                                        ]}>{reply}</Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                    </View>
                )}

                {/* AI context — persists independently of suggested replies */}
                {aiContext && (
                    <View style={[styles.aiContextBanner, { marginBottom: 14 }]}>
                        <View style={styles.aiContextHeader}>
                            <Icon name="psychology" size={12} color="#6366f1" />
                            <Text style={styles.aiContextLabel}>AI UNDERSTANDS</Text>
                        </View>
                        <Text style={styles.aiContextSummary}>{aiContext.summary}</Text>
                        {aiContext.keyFacts.length > 0 && (
                            <View style={styles.aiContextFacts}>
                                {aiContext.keyFacts.map((fact: string, fi: number) => (
                                    <View key={fi} style={styles.aiContextFact}>
                                        <Text style={styles.aiContextFactDot}>·</Text>
                                        <Text style={styles.aiContextFactText}>{fact}</Text>
                                    </View>
                                ))}
                            </View>
                        )}
                    </View>
                )}

                {/* AI thinking */}
                {aiThinking && (
                    <View style={styles.typingIndicator}>
                        <View style={[styles.avatarIcon, { backgroundColor: colors.borderStrong }]}>
                            <Text style={styles.avatarText}>MC</Text>
                        </View>
                        <View style={styles.typingDots}>
                            <View style={[styles.typingDot, { opacity: 0.4 }]} />
                            <View style={[styles.typingDot, { opacity: 0.7 }]} />
                            <View style={[styles.typingDot, { opacity: 1 }]} />
                        </View>
                    </View>
                )}
                <View style={{ height: 12 }} />
            </ScrollView>


            {/* ── Footer ── */}
            {/* Hold-to-record tooltip */}
            {isRecording && (
                <View style={styles.recordingTooltip}>
                    <View style={styles.recordingDot} />
                    <Text style={styles.recordingTooltipText}>Recording… release to send</Text>
                </View>
            )}
            <View style={styles.footer}>
                <View style={styles.inputContainer}>
                    <TouchableOpacity style={styles.attachButton} onPress={handleAttachment}>
                        <Icon name="camera-alt" size={22} color="#94a3b8" />
                    </TouchableOpacity>
                    <TextInput
                        style={styles.input}
                        placeholder={isResponder ? "Update status..." : "Type a message..."}
                        placeholderTextColor="#64748b"
                        value={statusInput}
                        onChangeText={setStatusInput}
                        onSubmitEditing={handleStatusUpdate}
                        returnKeyType="send"
                    />
                    {/* Mic button — hold to record, release to send */}
                    <TouchableOpacity
                        style={[
                            styles.micButton,
                            isRecording && styles.micButtonActive,
                        ]}
                        onPressIn={handleVoicePressIn}
                        onPressOut={handleVoicePressOut}
                        activeOpacity={0.7}
                    >
                        <Icon
                            name="mic"
                            size={22}
                            color={isRecording ? '#fff' : colors.textMuted}
                        />
                    </TouchableOpacity>
                </View>
                <TouchableOpacity style={styles.sendButton} onPress={handleStatusUpdate}>
                    <Icon name="send" size={20} color="#fff" />
                </TouchableOpacity>
            </View>

        </KeyboardAvoidingView>
    );
}

// ── Styles ────────────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bg,
        },

        // ── Header ────────────────────────────────────────────
        header: {
            paddingTop: 52,
            paddingHorizontal: 16,
            paddingBottom: 10,
            backgroundColor: colors.bg,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },

        // Row 1
        headerRow1: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 2,
        },
        headerRow1Center: {
            position: 'absolute',
            left: 0,
            right: 0,
            alignItems: 'center',
            top: 1
        },
        statusLiveLabel: {
            fontSize: 9,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 1.5,
            marginBottom: 2,
        },
        statusDotRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
        },
        statusLiveDot: {
            width: 8,
            height: 8,
            borderRadius: 4,
        },
        statusLiveValue: {
            fontSize: 15,
            fontWeight: '900',
            letterSpacing: 1,
        },

        // Row 2
        incidentId: {
            fontSize: 10,
            color: colors.textMuted,
            fontFamily: 'monospace',
            textAlign: 'left',
            marginBottom: 8,
            letterSpacing: 1.1
        },

        // Row 3: Map action
        mapOpenBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: `${colors.accent}14`,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: `${colors.accent}33`,
            marginBottom: 8,
        },

        // Row 4: Sensor status
        sensorRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
        },
        mapOpenBtnText: {
            flex: 1,
            fontSize: 11,
            color: colors.isDark ? "white": "black",
            fontWeight: '600',
        },
        sensorPill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 12,
            backgroundColor: colors.borderSubtle,
            borderWidth: 1,
            borderColor: colors.border,
        },
        sensorPillActive: {
            borderColor: `${colors.accentGreen}4D`,
            backgroundColor: `${colors.accentGreen}12`,
        },
        sensorPillText: {
            fontSize: 10,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 0.5,
        },
        sensorDot: {
            width: 5,
            height: 5,
            borderRadius: 3,
            backgroundColor: colors.textMuted,
        },

        // ── Timeline ──────────────────────────────────────────
        timeline: {
            flex: 1,
            paddingHorizontal: 14,
            paddingTop: 14,
        },
        timelineEntry: {
            marginBottom: 14,
        },

        // ── Chat Bubbles — Avatar ─────────────────────────────
        avatarIcon: {
            width: 30,
            height: 30,
            borderRadius: 15,
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
        },
        avatarText: {
            fontSize: 10,
            fontWeight: '900',
            color: colors.textSecondary,
            letterSpacing: 0.5,
        },

        // ── Chat Bubbles — OWN (right) ────────────────────────
        ownMessageRow: {
            alignItems: 'flex-end',
            marginLeft: 48,
        },
        ownBubble: {
            backgroundColor: colors.isDark ? '#334155' : '#2563eb',
            borderRadius: 18,
            borderBottomRightRadius: 4,
            padding: 12,
            maxWidth: '90%',
        },
        ownBubbleText: {
            color: '#fff',
            fontSize: 14,
            lineHeight: 20,
        },
        ownBubbleTime: {
            color: 'rgba(255,255,255,0.55)',
            fontSize: 9,
            marginTop: 5,
            textAlign: 'right',
        },

        // ── Chat Bubbles — OTHER (left) ───────────────────────
        otherMessageRow: {
            flexDirection: 'row',
            alignItems: 'flex-end',
            marginRight: 48,
            gap: 8,
        },
        otherBubble: {
            backgroundColor: colors.isDark ? colors.bgCard : '#f1f5f9',
            borderRadius: 18,
            borderBottomLeftRadius: 4,
            padding: 12,
            flex: 1,
            borderWidth: 1,
            borderColor: colors.isDark ? colors.borderStrong : '#cbd5e1',
        },
        aiBubble: {
            backgroundColor: colors.isDark ? 'rgba(30, 58, 138, 0.35)' : '#eff6ff',
            borderColor: colors.isDark ? 'rgba(96, 165, 250, 0.2)' : '#bfdbfe',
        },
        otherSenderLabel: {
            fontSize: 9,
            fontWeight: '800',
            color: colors.textMuted,
            marginBottom: 5,
            letterSpacing: 0.8,
        },
        otherBubbleText: {
            color: colors.text,
            fontSize: 14,
            lineHeight: 20,
        },
        otherBubbleTime: {
            color: colors.textMuted,
            fontSize: 9,
            marginTop: 5,
        },

        // ── Suggested Replies ─────────────────────────────────
        suggestedRepliesWrap: {
            marginTop: 10,
            marginLeft: 38,
        },
        suggestedLabel: {
            fontSize: 9,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 1.2,
            marginBottom: 8,
        },
        suggestedPillsRow: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            gap: 8,
        },
        suggestedPill: {
            backgroundColor: `${colors.accentGreen}1F`,
            borderWidth: 1,
            borderColor: `${colors.accentGreen}59`,
            borderRadius: 16,
            paddingHorizontal: 14,
            paddingVertical: 8,
        },
        suggestedPillText: {
            fontSize: 13,
            fontWeight: '700',
            color: colors.accentGreen,
        },
        suggestedPillDanger: {
            backgroundColor: `${colors.accentRed}1F`,
            borderColor: `${colors.accentRed}59`,
        },
        suggestedPillTextDanger: {
            color: colors.accentRed,
        },

        // ── Audio ─────────────────────────────────────────────
        audioEntry: {
            flexDirection: 'row',
            backgroundColor: colors.bgCard,
            borderRadius: 14,
            padding: 12,
            gap: 12,
        },
        audioIcon: {
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: `${colors.accent}26`,
            alignItems: 'center',
            justifyContent: 'center',
        },
        audioContent: { flex: 1, justifyContent: 'center' },
        audioText: { color: colors.text, fontSize: 13, marginBottom: 2 },
        timestamp: { fontSize: 9, color: colors.textMuted, fontFamily: 'monospace' },
        playingIndicator: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            paddingLeft: 8,
        },
        playingBar: {
            width: 3,
            borderRadius: 2,
            backgroundColor: colors.accent,
        },
        transcriptionBlock: {
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 4,
            marginTop: 6,
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
        },
        transcriptionText: {
            flex: 1,
            fontSize: 11,
            color: colors.textSecondary,
            fontStyle: 'italic',
            lineHeight: 16,
        },

        // ── Typing Indicator ──────────────────────────────────
        typingIndicator: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 2,
            paddingVertical: 10,
            gap: 8,
        },
        typingDots: { flexDirection: 'row', gap: 4 },
        typingDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.textMuted },

        // ── Footer ────────────────────────────────────────────
        footer: {
            backgroundColor: colors.bg,
            borderTopWidth: 1,
            borderTopColor: colors.border,
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
        },
        inputContainer: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 24,
            paddingHorizontal: 4,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        attachButton: {
            padding: 10,
        },
        micButton: {
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
        },
        micButtonActive: {
            backgroundColor: '#ef4444',
            shadowColor: '#ef4444',
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 0.5,
            shadowRadius: 8,
            elevation: 6,
        },
        recordingTooltip: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 6,
            backgroundColor: '#ef444418',
            borderTopWidth: 1,
            borderTopColor: '#ef444430',
        },
        recordingDot: {
            width: 7,
            height: 7,
            borderRadius: 3.5,
            backgroundColor: '#ef4444',
        },
        recordingTooltipText: {
            fontSize: 11,
            fontWeight: '600',
            color: '#ef4444',
            letterSpacing: 0.4,
        },
        input: {
            flex: 1,
            color: colors.text,
            paddingHorizontal: 8,
            paddingVertical: 12,
            fontSize: 14,
        },
        sendButton: {
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: colors.accent,
            justifyContent: 'center',
            alignItems: 'center',
        },

        // ── Intake Menu ───────────────────────────────────────
        intakeContainer: { flex: 1, backgroundColor: colors.bg },
        intakeHeader: { padding: 24, paddingTop: 60, borderBottomWidth: 1, borderColor: colors.border },
        intakeTitle: { fontSize: 24, fontWeight: '900', color: colors.text, marginBottom: 8 },
        intakeSub: { fontSize: 13, color: colors.textSecondary, lineHeight: 20 },
        intakeScroll: {
            padding: 16,
            paddingBottom: 40,
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
        },
        intakeCard: {
            width: '48%',
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 16,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            marginBottom: 12,
            alignItems: 'center',
            justifyContent: 'center',
        },
        intakeCardTitle: { fontSize: 14, fontWeight: '700', color: colors.text, textAlign: 'center' },
        intakeCancelBtn: { padding: 20, alignItems: 'center', borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.bgTertiary },
        intakeCancelText: { color: colors.textMuted, fontSize: 16, fontWeight: '700' },

        // ── Suggested replies header ──────────────────────────
        suggestedHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 8,
        },
        aiThinkingPill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: colors.isDark ? '#1e1b4b' : '#ede9fe',
            borderRadius: 10,
            paddingHorizontal: 7,
            paddingVertical: 2,
        },
        aiThinkingText: {
            color: colors.accentPurple,
            fontSize: 10,
            fontWeight: '600',
        },

        // ── AI context banner ─────────────────────────────────
        aiContextBanner: {
            marginTop: 10,
            backgroundColor: colors.isDark ? '#0f0e2a' : '#f5f3ff',
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.isDark ? '#312e81' : '#ddd6fe',
            padding: 10,
        },
        aiContextHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            marginBottom: 4,
        },
        aiContextLabel: {
            color: colors.accentPurple,
            fontSize: 9,
            fontWeight: '700',
            letterSpacing: 1.2,
        },
        aiContextSummary: {
            color: colors.isDark ? '#c7d2fe' : '#4f46e5',
            fontSize: 12,
            lineHeight: 17,
            marginBottom: 6,
        },
        aiContextFacts: {
            gap: 2,
        },
        aiContextFact: {
            flexDirection: 'row',
            gap: 4,
        },
        aiContextFactDot: {
            color: colors.accentPurple,
            fontSize: 13,
            lineHeight: 17,
        },
        aiContextFactText: {
            color: colors.textSecondary,
            fontSize: 11,
            lineHeight: 17,
            flex: 1,
        },
        mediaImage: {
            width: 220,
            height: 160,
            borderRadius: 12,
            marginBottom: 4,
        },
        videoPlaceholder: {
            width: 220,
            height: 120,
            borderRadius: 12,
            backgroundColor: `${colors.accent}1A`,
            borderWidth: 1,
            borderColor: `${colors.accent}40`,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            marginBottom: 4,
        },
        videoPlaceholderText: {
            color: colors.textSecondary,
            fontSize: 11,
            maxWidth: 180,
        },
        liveTranscriptBubble: {
            backgroundColor: colors.isDark ? 'rgba(30, 58, 138, 0.1)' : 'rgba(239,68,68,0.05)',
            borderColor: `${colors.accentRed}33`,
            borderWidth: 1,
        },
        liveTranscriptHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginBottom: 4,
        },
        liveTranscriptLabel: {
            fontSize: 9,
            fontWeight: '800',
            color: colors.accentRed,
            letterSpacing: 1,
        },
        liveTranscriptScroll: {
            maxHeight: 40,
        },
        liveTranscriptText: {
            color: colors.isDark ? '#fca5a5' : colors.accentRed,
            fontSize: 12,
            lineHeight: 20,
            fontStyle: 'italic',
        },

    });
}

