import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    Vibration,
    Alert,
    ScrollView,
    ActivityIndicator,
    PanResponder,
    AppState,
    AppStateStatus,
    DeviceEventEmitter,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useIsFocused, CommonActions } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
    startMonitoringSession,
    checkInSession,
    endMonitoringSession,
    getActiveSessionId,
    postTelemetry,
    escalateSession,
} from '../utils/monitoringService';
import { createIncident, addAIMessage } from '../utils/incidentApi';
import { getBackgroundListener } from '../utils/BackgroundListener';
import { getCheckInEnabled } from '../utils/storage';
import { showCheckInTimer, cancelCheckInTimer, requestNotificationPermission } from '../utils/lockScreenNotification';
import { startCheckInLiveActivity, updateCheckInLiveActivity, endCheckInLiveActivity, consumePendingWidgetCheckIn } from '../utils/liveActivity';
import { audioRecorder } from '../utils/audioRecorder';
import { call911 } from '../utils/emergencyCall';
import { logShiftCheckin, logShiftEmergencyActivated } from '../utils/analytics';
import Geolocation from '@react-native-community/geolocation';
import NetInfo from '@react-native-community/netinfo';
import DeviceInfo from 'react-native-device-info';
import { getFallDetector } from '../utils/FallDetection';
import HoldButton from '../components/HoldButton';
import FeedbackButton from '../components/FeedbackButton';
import { useTheme } from '../contexts/ThemeContext';
import { useWatchBridge } from '../utils/useWatchBridge';

const { width: SCREEN_WIDTH } = require('react-native').Dimensions.get('window') as { width: number; height: number };
// 20px horizontal padding on each side, 8px gap between the two sliders
const SLIDER_WIDTH = Math.floor((SCREEN_WIDTH - 40 - 8) / 2);

// Precomputed arc thumb path — 21 points approximate the semicircle well
const GAUGE_RADIUS = 130;
const GAUGE_THUMB_R = 120; // midpoint of 20px border
const THUMB_N = 21;
const THUMB_INPUT = Array.from({ length: THUMB_N }, (_, i) => (i / (THUMB_N - 1)) * 100);
const THUMB_X = THUMB_INPUT.map(s => GAUGE_RADIUS + GAUGE_THUMB_R * Math.cos((1 - s / 100) * Math.PI) - 8);
const THUMB_Y = THUMB_INPUT.map(s => GAUGE_RADIUS - GAUGE_THUMB_R * Math.sin((1 - s / 100) * Math.PI) - 8);

type RootStackParamList = {
    LoneWorker: undefined;
    ShiftMode: { sessionId: string | null; checkInInterval: number; locationOverride?: string; locationOverrideCoords?: { lat: number; lng: number } };
    Settings: undefined;
    Timeline: { category: any; incidentId: string; incidentNumber: string; initialTimeline: any[]; triggerSource?: 'slider' | 'immediate'; fromScreen?: 'ShiftMode'; locationOverride?: string; triggerContext?: { transcript?: string; safeScore: number } };
    EmergencyActive: { sessionId: string | null; locationOverride?: string };
};

type Props = NativeStackScreenProps<RootStackParamList, 'ShiftMode'>;

type LogEntry = {
    time: string;
    label: string;
    type: 'start' | 'checkin' | 'missed' | 'alert' | 'voice';
    transcript?: string;
};

export default function ShiftModeScreen({ route, navigation }: Props) {
    const { sessionId, checkInInterval, locationOverride, locationOverrideCoords } = route.params;
    const isFocused = useIsFocused();
    const mountedRef = useRef(true);
    const [currentSessionId, setCurrentSessionId] = useState<string | null>(sessionId);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const { sendIncidentUpdate } = useWatchBridge();

    const [countdown, setCountdown] = useState(checkInInterval);
    const countdownRef = useRef(checkInInterval);
    useEffect(() => { countdownRef.current = countdown; }, [countdown]);
    const [status, setStatus] = useState<'OK' | 'CHECK_IN_DUE' | 'ALERT'>('OK');
    const statusRef = useRef<'OK' | 'CHECK_IN_DUE' | 'ALERT'>('OK');
    useEffect(() => { statusRef.current = status; }, [status]);
    const [lastCheckIn, setLastCheckIn] = useState(new Date());
    const [shiftLog, setShiftLog] = useState<LogEntry[]>([
        {
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            label: 'Safe mode activated',
            type: 'start',
        },
    ]);

    const [expandedVoiceEntries, setExpandedVoiceEntries] = useState<Set<number>>(new Set());

    const [panicActive, setPanicActive] = useState(false);
    const [panicCountdown, setPanicCountdown] = useState(3);
    const panicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const missedCheckInCountRef = useRef(0);

    const [checkInEnabled, setCheckInEnabled] = useState(true);
    const [isNavigating, setIsNavigating] = useState(false);

    useEffect(() => {
        return () => { mountedRef.current = false; };
    }, []);

    // Request notification permission for lock screen timer
    useEffect(() => {
        requestNotificationPermission().catch(() => {});
    }, []);

    // ── Live Activity (iOS) — shows safe score in Dynamic Island / lock screen. ──
    const checkInEnabledRef = useRef(checkInEnabled);
    useEffect(() => { checkInEnabledRef.current = checkInEnabled; }, [checkInEnabled]);

    useEffect(() => {
        // Check-in countdown disabled — live activity shows safe score only.
        startCheckInLiveActivity(0, 'OK', dangerScoreRef.current, false);
        console.log('[ShiftMode] Live Activity started (score mode)');
        return () => {
            endCheckInLiveActivity();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []); // start once on mount, end on unmount

    // ── Android: persistent notification when backgrounded ────────────────
    const appStateRef = useRef<AppStateStatus>(AppState.currentState);
    useEffect(() => {
        const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
            const prevState = appStateRef.current;
            appStateRef.current = nextState;

            if (prevState === 'active' && nextState !== 'active' && isFocused && checkInEnabledRef.current) {
                const dueAt = Date.now() + countdownRef.current * 1000;
                showCheckInTimer(dueAt).catch(() => {});
            } else if (nextState === 'active') {
                cancelCheckInTimer().catch(() => {});
                // Sync a check-in that was triggered from the lock screen widget button
                consumePendingWidgetCheckIn().then(hasPending => {
                    if (hasPending) handleCheckIn();
                }).catch(() => {});
            }
        });
        return () => {
            subscription.remove();
            cancelCheckInTimer().catch(() => {});
        };
    }, [isFocused]);

    useEffect(() => {
        getCheckInEnabled().then(setCheckInEnabled);
    }, []);

    // ── Danger Score ──────────────────────────────────────
    const initialScore = Math.floor(Math.random() * 11) + 85; // random 85–95
    const [dangerScore, setDangerScore] = useState(initialScore);
    const [prevDangerScore, setPrevDangerScore] = useState(initialScore);
    const dangerScoreAnim = useRef(new Animated.Value(initialScore)).current;
    const dangerTrendAnim = useRef(new Animated.Value(0)).current;
    const [lastScoreReason, setLastScoreReason] = useState<string | null>(null);
    const scoreIncidentFiredRef = useRef(false);
    // Ref so async callbacks always read the current score without stale closure issues
    const dangerScoreRef = useRef(initialScore);
    // Ref so applyScoreDelta can call navigateToChat without a forward-reference error
    const navigateToChatRef = useRef<(id: string, incidentNumber: string, category: any, source?: 'slider' | 'immediate') => Promise<void>>(() => Promise.resolve());
    // Tracks the latest voice transcript from the BackgroundListener for escalation context
    const latestTranscriptRef = useRef<string>('');

    // ── Gauge drag ────────────────────────────────────────
    const gaugeRef = useRef<View>(null);
    const gaugePageXRef = useRef(0);
    const gaugePageYRef = useRef(0);
    const dragStartScoreRef = useRef(initialScore);
    const applyDragScoreRef = useRef((_px: number, _py: number) => {});
    const onDragReleaseRef = useRef(() => {});
    const [gaugeScrollLocked, setGaugeScrollLocked] = useState(false);
    const setGaugeScrollLockedRef = useRef(setGaugeScrollLocked);
    setGaugeScrollLockedRef.current = setGaugeScrollLocked;

    const gaugePanResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponderCapture: () => true,
            onMoveShouldSetPanResponderCapture: () => true,
            onPanResponderGrant: (evt) => {
                setGaugeScrollLockedRef.current(true);
                dragStartScoreRef.current = dangerScoreRef.current;
                applyDragScoreRef.current(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
            },
            onPanResponderMove: (evt) => {
                applyDragScoreRef.current(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
            },
            onPanResponderRelease: () => {
                setGaugeScrollLockedRef.current(false);
                onDragReleaseRef.current();
            },
            onPanResponderTerminate: () => {
                setGaugeScrollLockedRef.current(false);
            },
        })
    ).current;

    const applyScoreDelta = useCallback((delta: number, label: string) => {
        // Freeze the score once an incident is active — don't let it keep dropping.
        if (statusRef.current === 'ALERT') return;
        setDangerScore(current => {
            const next = Math.min(100, Math.max(1, Math.round(current + delta)));
            dangerScoreRef.current = next;
            setPrevDangerScore(current);
            setLastScoreReason(`${delta > 0 ? '+' : ''}${delta} · ${label}`);

            Animated.timing(dangerScoreAnim, {
                toValue: next,
                duration: 800,
                useNativeDriver: false,
            }).start();

            const dir = next > current ? 1 : next < current ? -1 : 0;
            dangerTrendAnim.setValue(dir);
            Animated.timing(dangerTrendAnim, { toValue: 0, duration: 2000, useNativeDriver: false }).start();

            // Report every score change to the backend in real time
            getActiveSessionId().then(sid => {
                if (sid) postTelemetry(sid, 'custom', { event: 'safe_score_update', delta, label }, next);
            });

            return next;
        });
        Vibration.vibrate(delta > 0 ? [0, 80, 60, 80] : 40);
    }, [dangerScoreAnim, dangerTrendAnim]);

    // ── Score-based incident trigger ──────────────────────
    // Runs after every dangerScore state update. The ref guard ensures we fire
    // exactly once no matter how many rapid score drops push the value below 25.
    useEffect(() => {
        if (dangerScore >= 25 || scoreIncidentFiredRef.current) return;
        scoreIncidentFiredRef.current = true;
        const score = dangerScore;
        const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setShiftLog(log => [
            ...log,
            { time: now, label: 'Safe score critical — incident auto-triggered', type: 'alert' },
        ]);
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);
        setStatus('ALERT');
        getActiveSessionId().then(async sid => {
            let escalated = false;
            if (sid) {
                await postTelemetry(sid, 'custom', { event: 'safe_score_critical' }, score).catch(() => {});
                const res = await escalateSession(sid, {
                    reason: 'score_threshold',
                    transcript: latestTranscriptRef.current || undefined,
                });
                if (res?.incident_id) {
                    escalated = true;
                    const id = res.incident_id;
                    const num = res.incident_number || id;
                    const contextMsg = `Shield AI automatically triggered this incident. Worker's safety score dropped to ${score}/100 (critical threshold: 25).${latestTranscriptRef.current ? ` Last voice context: "${latestTranscriptRef.current}"` : ''}`;
                    addAIMessage(id, contextMsg, 'ai_action', { trigger_reason: 'ai_score', safe_score: score }).catch(() => {});
                    if (mountedRef.current) navigateToChatRef.current(id, num, 'generic', 'immediate');
                }
                await endMonitoringSession(sid, 'panic');
                resolvedSidRef.current = null;
            }
            if (!escalated) {
                createIncident({ emergency_type: 'generic', trigger_source: 'ai_detected' })
                    .then(({ id, incident_number }) => {
                        const contextMsg = `Shield AI automatically triggered this incident. Worker's safety score dropped to ${score}/100 (critical threshold: 25).${latestTranscriptRef.current ? ` Last voice context: "${latestTranscriptRef.current}"` : ''}`;
                        addAIMessage(id, contextMsg, 'ai_action', { trigger_reason: 'ai_score', safe_score: score }).catch(() => {});
                        if (mountedRef.current) navigateToChatRef.current(id, incident_number, 'generic', 'immediate');
                    })
                    .catch(e => console.error('[ShiftMode] Failed to create score incident:', e));
            }
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dangerScore]);

    const handleMissedCheckIn = useCallback(() => {
        const newMissed = missedCheckInCountRef.current + 1;
        missedCheckInCountRef.current = newMissed;
        const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        if (newMissed === 1) {
            applyScoreDelta(-10, 'Missed check-in');
            setStatus('CHECK_IN_DUE');
            Vibration.vibrate([0, 300, 100, 300]);
            setShiftLog(log => [
                ...log,
                { time: now, label: 'Missed check-in (1 of 3) — safety score reduced', type: 'missed' },
            ]);
            Alert.alert('Check-In Missed', 'You missed your scheduled check-in. Please check in now.', [{ text: 'OK' }]);
        } else if (newMissed === 2) {
            applyScoreDelta(-20, 'Missed check-in (2nd)');
            setStatus('CHECK_IN_DUE');
            Vibration.vibrate([0, 400, 100, 400]);
            setShiftLog(log => [
                ...log,
                { time: now, label: 'Missed check-in (2 of 3) — safety score reduced further', type: 'missed' },
            ]);
            Alert.alert('Second Check-In Missed', 'You have now missed 2 consecutive check-ins. One more will trigger an emergency incident.', [{ text: 'OK' }]);
        } else {
            missedCheckInCountRef.current = 0;
            setStatus('ALERT');
            Vibration.vibrate([0, 500, 200, 500, 200, 500]);
            setShiftLog(log => [
                ...log,
                { time: now, label: 'Missed check-in (3 of 3) — incident triggered', type: 'alert' },
            ]);
            getActiveSessionId().then(async sid => {
                let escalated = false;
                if (sid) {
                    await postTelemetry(sid, 'custom', { event: 'missed_checkin_incident' }, dangerScoreRef.current).catch(() => {});
                    const res = await escalateSession(sid, {
                        reason: 'missed_checkin',
                        transcript: latestTranscriptRef.current || undefined,
                    });
                    if (res?.incident_id) {
                        escalated = true;
                        const id = res.incident_id;
                        const num = res.incident_number || id;
                        const contextMsg = `Worker missed 3 consecutive check-ins. Incident auto-triggered.${latestTranscriptRef.current ? ` Last voice context: "${latestTranscriptRef.current}"` : ''}`;
                        addAIMessage(id, contextMsg, 'ai_action', { trigger_reason: 'missed_checkin' }).catch(() => {});
                        if (mountedRef.current) navigateToChatRef.current(id, num, 'generic', 'immediate');
                    }
                    await endMonitoringSession(sid, 'panic');
                    resolvedSidRef.current = null;
                }
                if (!escalated) {
                    createIncident({ emergency_type: 'generic', trigger_source: 'missed_checkin' })
                        .then(({ id, incident_number }) => {
                            const contextMsg = `Worker missed 3 consecutive check-ins. Incident auto-triggered.${latestTranscriptRef.current ? ` Last voice context: "${latestTranscriptRef.current}"` : ''}`;
                            addAIMessage(id, contextMsg, 'ai_action', { trigger_reason: 'missed_checkin' }).catch(() => {});
                            if (mountedRef.current) navigateToChatRef.current(id, incident_number, 'generic', 'immediate');
                        })
                        .catch(e => console.error('[ShiftMode] Failed to create missed check-in incident:', e));
                }
            });
        }
    }, [applyScoreDelta]);

    const toggleVoiceEntry = useCallback((idx: number) => {
        setExpandedVoiceEntries(prev => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx);
            else next.add(idx);
            return next;
        });
    }, []);

    const pulseAnim = useRef(new Animated.Value(1)).current;
    const ringGlow = useRef(new Animated.Value(0)).current;
    const wave1 = useRef(new Animated.Value(0)).current;
    const wave2 = useRef(new Animated.Value(0)).current;
    const wave3 = useRef(new Animated.Value(0)).current;

    const CHECK_IN_WARNING = Math.floor(checkInInterval * 0.2);

    // Keep the safe score in the live activity and watch current whenever it changes.
    useEffect(() => {
        updateCheckInLiveActivity(0, 'OK', dangerScore, false);
        sendIncidentUpdate({ safeScore: dangerScore });
    }, [dangerScore, sendIncidentUpdate]);

    // ── Background Listener ───────────────────────────────
    useEffect(() => {
        const listener = getBackgroundListener();
        // When focus is lost (e.g. navigating to Timeline) we do NOT stop here.
        // navigateToChat already awaits listener.stop() before navigation begins,
        // so by the time isFocused flips to false the listener is already stopped.
        // Calling stop() again here would race with Timeline's Voice.start().
        if (!isFocused) return;
        listener.start(
            // Panic phrase detected — log as alert
            (result) => {
                const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setShiftLog(log => [
                    ...log,
                    {
                        time: now,
                        label: `Panic phrase detected: "${result.matchedKeyword}"`,
                        type: 'alert',
                        transcript: result.detectedPhrase,
                    },
                ]);
                Vibration.vibrate([0, 300, 100, 300]);
            },
            undefined,
            // Every finalized speech result — update last voice entry in-place,
            // or append a new one when a new utterance starts after a gap
            (text) => {
                latestTranscriptRef.current = text;
                const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setShiftLog(log => {
                    const last = log[log.length - 1];
                    if (last?.type === 'voice') {
                        return [...log.slice(0, -1), { ...last, transcript: text, time: now }];
                    }
                    return [...log, { time: now, label: 'AI: Voice transcript', type: 'voice', transcript: text }];
                });
            },
            // Score change from keyword/AI analysis — post audio_analysis telemetry
            (event) => {
                applyScoreDelta(event.delta, event.label);
                const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setShiftLog(log => [
                    ...log,
                    {
                        time: now,
                        label: `${event.direction === 'danger' ? '⬇ Safety' : '⬆ Safety'}: ${event.label}`,
                        type: event.direction === 'danger' ? 'alert' : 'checkin',
                    },
                ]);
                const sid = resolvedSidRef.current;
                if (sid) {
                    postTelemetry(sid, 'audio_analysis', {
                        sentiment: Math.max(-1, Math.min(1, event.delta / 40)),
                        tone: event.direction === 'danger' ? 'distressed' : 'calm',
                        keywords: event.matchedPhrase ? [event.matchedPhrase] : [],
                        speech_detected: true,
                        duration_s: null,
                    }, dangerScoreRef.current).catch(() => {});
                }
            },
        ).catch(e => console.warn('[ShiftMode] BackgroundListener failed to start:', e));
        // Only stop if still listening — navigateToChat already stops it before
        // navigation, so this guard prevents a redundant stop from racing with
        // Timeline's Voice.start() in cases where the listener was already torn down.
        return () => { if (listener.getIsListening()) void listener.stop(); };
    }, [isFocused]);

    // ── Pulse ring animation ──────────────────────────────
    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.06, duration: 1800, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 1800, useNativeDriver: true }),
            ])
        );
        pulse.start();
        return () => pulse.stop();
    }, []);

    // ── Glow animation ────────────────────────────────────
    useEffect(() => {
        const glow = Animated.loop(
            Animated.sequence([
                Animated.timing(ringGlow, { toValue: 1, duration: 2400, useNativeDriver: true }),
                Animated.timing(ringGlow, { toValue: 0, duration: 2400, useNativeDriver: true }),
            ])
        );
        glow.start();
        return () => glow.stop();
    }, []);

    // ── Wave animations (on alert) ───────────────────────
    useEffect(() => {
        if (status !== 'CHECK_IN_DUE' && status !== 'ALERT' && !panicActive) return;
        const animations = [wave1, wave2, wave3].map((anim, i) =>
            Animated.loop(
                Animated.sequence([
                    Animated.delay(i * 700),
                    Animated.timing(anim, { toValue: 1, duration: 1800, useNativeDriver: true }),
                    Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: true }),
                ])
            )
        );
        animations.forEach(a => a.start());
        return () => animations.forEach(a => a.stop());
    }, [status, panicActive]);

    // ── Session lifecycle — start on mount, end on unmount ──
    const resolvedSidRef = useRef<string | null>(null);
    useEffect(() => {
        const init = async () => {
            // If a session ID was passed via nav params, use it; otherwise start a fresh one.
            let sid = currentSessionId ?? (await getActiveSessionId());
            if (!sid) {
                const checkInActive = await getCheckInEnabled();
                const startLocation = await new Promise<{ lat: number; lng: number; accuracy_m: number } | null>(resolve => {
                    Geolocation.getCurrentPosition(
                        pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy_m: pos.coords.accuracy }),
                        () => resolve(null),
                        { enableHighAccuracy: true, timeout: 5000 },
                    );
                });
                sid = await startMonitoringSession(checkInActive ? checkInInterval : null, {}, { location: startLocation ?? undefined });
                console.log('[ShiftMode] New monitoring session started:', sid, 'start_location:', startLocation);
            } else {
                console.log('[ShiftMode] Resuming existing session:', sid);
            }
            if (!mountedRef.current || !sid) return;
            resolvedSidRef.current = sid;
            setCurrentSessionId(sid);
            // Post the initial safe score immediately so the backend has it from session open
            postTelemetry(sid, 'custom', { event: 'session_open' }, dangerScoreRef.current).catch(() => { });
            // audioRecorder.startChunkedRecording(sid).catch(e =>
            //     console.warn('[ShiftMode] Audio recording failed to start:', e)
            // );
        };

        init().catch(e => console.warn('[ShiftMode] Session init failed:', e));

        return () => {
            audioRecorder.stopChunkedRecording().catch(() => { });
            if (resolvedSidRef.current) {
                endMonitoringSession(resolvedSidRef.current, 'manual').catch(() => { });
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Location + speed telemetry ────────────────────────
    useEffect(() => {
        const watchId = Geolocation.watchPosition(
            (position) => {
                const { latitude, longitude, accuracy, speed } = position.coords;
                const sid = resolvedSidRef.current;
                if (!sid) return;
                postTelemetry(sid, 'location', { lat: latitude, lng: longitude, accuracy_m: accuracy }).catch(() => {});
                if (speed != null && speed >= 0) {
                    postTelemetry(sid, 'speed', { kmh: Math.round(speed * 3.6 * 10) / 10 }).catch(() => {});
                }
            },
            (error) => console.warn('[ShiftMode] Location watch error:', error.message),
            { enableHighAccuracy: true, distanceFilter: 20, interval: 15000, fastestInterval: 10000 },
        );
        return () => Geolocation.clearWatch(watchId);
    }, []);

    // ── Battery + connectivity telemetry (every 60 s) ─────
    useEffect(() => {
        const postDeviceTelemetry = async () => {
            const sid = resolvedSidRef.current;
            if (!sid) return;

            const [batteryLevel, isCharging, netState] = await Promise.all([
                DeviceInfo.getBatteryLevel(),
                DeviceInfo.isBatteryCharging(),
                NetInfo.fetch(),
            ]);

            if (batteryLevel >= 0) {
                postTelemetry(sid, 'battery', {
                    level_pct: Math.round(batteryLevel * 100),
                    charging: isCharging,
                    low_power_mode: batteryLevel < 0.2 && !isCharging,
                }, dangerScoreRef.current).catch(() => {});
            }

            postTelemetry(sid, 'connectivity', {
                effective_type: netState.type ?? null,
                downlink_mbps: (netState.details as any)?.linkSpeed ?? null,
                rtt_ms: null,
                wifi_rssi: netState.type === 'wifi' ? ((netState.details as any)?.strength ?? null) : null,
            }).catch(() => {});
        };

        postDeviceTelemetry();
        const interval = setInterval(postDeviceTelemetry, 60_000);
        return () => clearInterval(interval);
    }, []);

    // ── Fall detection telemetry ──────────────────────────
    useEffect(() => {
        const detector = getFallDetector();
        detector.start(
            async (_event) => {
                const sid = resolvedSidRef.current;
                const location = await new Promise<{ lat: number; lng: number; accuracy_m: number } | null>(resolve => {
                    Geolocation.getCurrentPosition(
                        pos => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy_m: pos.coords.accuracy }),
                        () => resolve(null),
                        { enableHighAccuracy: false, timeout: 3000 },
                    );
                });
                if (sid) {
                    postTelemetry(sid, 'fall_detected', {
                        ...(location && { location }),
                    }, dangerScoreRef.current).catch(() => {});
                }
                applyScoreDelta(-25, 'Fall detected');
            },
        );
        return () => detector.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Countdown timer ───────────────────────────────────
    useEffect(() => {
        if (!isFocused) return;

        const timer = setInterval(() => {
            setCountdown(prev => {
                if (prev <= 1) {
                    setTimeout(() => handleMissedCheckIn(), 0);
                    return checkInInterval;
                }
                if (prev <= CHECK_IN_WARNING && status === 'OK') {
                    setStatus('CHECK_IN_DUE');
                    Vibration.vibrate([0, 200, 100, 200]);
                }
                return prev - 1;
            });
        }, 1000);
        return () => clearInterval(timer);
    }, [checkInInterval, CHECK_IN_WARNING, status, isFocused, handleMissedCheckIn]);

    // ── Actions ───────────────────────────────────────────
    const handleCheckIn = useCallback(async () => {
        logShiftCheckin({ session_id: currentSessionId ?? 'unknown' });
        missedCheckInCountRef.current = 0;
        setCountdown(checkInInterval);
        setStatus('OK');
        setLastCheckIn(new Date());
        Vibration.vibrate(100);

        const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setShiftLog(log => [
            ...log,
            { time: now, label: 'Checked in — all good', type: 'checkin' },
        ]);

        const sid = currentSessionId || (await getActiveSessionId());
        if (sid) {
            await checkInSession(sid);
            // Report current score alongside check-in so backend always has fresh data
            postTelemetry(sid, 'custom', { event: 'check_in' }, dangerScoreRef.current).catch(() => { });
        }

        // Refresh the lock screen timer with the new due time if backgrounded
        if (appStateRef.current !== 'active' && checkInEnabled) {
            const dueAt = Date.now() + checkInInterval * 1000;
            showCheckInTimer(dueAt).catch(() => {});
        }
    }, [currentSessionId, checkInInterval, checkInEnabled]);

    // Handle check-in triggered from the lock screen widget button
    useEffect(() => {
        const sub = DeviceEventEmitter.addListener('widget:checkin', handleCheckIn);
        return () => sub.remove();
    }, [handleCheckIn]);

    const navigateToChat = useCallback(async (id: string, incidentNumber: string, category: any, source: 'slider' | 'immediate' = 'slider') => {
        // Stop the listener fully before navigating so Timeline's Voice.start()
        // doesn't race with our async listener.stop() / Voice.destroy().
        await getBackgroundListener().stop();
        navigation.navigate('Timeline', {
            incidentId: id,
            incidentNumber,
            category,
            initialTimeline: [],
            triggerSource: source,
            fromScreen: 'ShiftMode',
            locationOverride,
            triggerContext: {
                transcript: latestTranscriptRef.current || undefined,
                safeScore: dangerScoreRef.current,
            },
        });
    }, [navigation, locationOverride]);
    navigateToChatRef.current = navigateToChat;

    const postIncidentContext = useCallback((incidentId: string, triggerReason: 'manual_help' | 'ai_score', score: number, transcript?: string) => {
        let msg: string;
        if (triggerReason === 'manual_help') {
            msg = `Worker manually triggered a help request from Safe Mode. Safety score at time of trigger: ${score}/100.`;
        } else {
            msg = `Shield AI automatically triggered this incident. Worker's safety score dropped to ${score}/100 (critical threshold: 25).`;
        }
        if (transcript) {
            msg += ` Last voice context: "${transcript}"`;
        }
        addAIMessage(incidentId, msg, 'ai_action', { trigger_reason: triggerReason, safe_score: score }).catch(() => {});
    }, []);


    const handleImmediatePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        logShiftEmergencyActivated({ session_id: currentSessionId ?? 'unknown' });
        setStatus('ALERT');
        setIsNavigating(true);
        Vibration.vibrate([0, 500, 200, 500]);

        getActiveSessionId().then(async sid => {
            let escalated = false;
            await audioRecorder.stopChunkedRecording();
            if (sid) {
                await postTelemetry(sid, 'custom', { event: 'panic_button_immediate', ...(locationOverrideCoords && { lat: locationOverrideCoords.lat, lng: locationOverrideCoords.lng }) }, dangerScoreRef.current).catch(() => {});
                const res = await escalateSession(sid, {
                    reason: 'manual_sos',
                    transcript: latestTranscriptRef.current || undefined,
                });
                if (res?.incident_id) {
                    escalated = true;
                    const id = res.incident_id;
                    const num = res.incident_number || id;
                    postIncidentContext(id, 'manual_help', dangerScoreRef.current, latestTranscriptRef.current || undefined);
                    navigateToChat(id, num, 'generic', 'immediate');
                }
                await endMonitoringSession(sid, 'panic');
                resolvedSidRef.current = null;
            }
            if (!escalated) {
                createIncident({ emergency_type: 'generic', trigger_source: 'ui_button' })
                    .then(({ id, incident_number }) => {
                        postIncidentContext(id, 'manual_help', dangerScoreRef.current, latestTranscriptRef.current || undefined);
                        navigateToChat(id, incident_number, 'generic', 'immediate');
                    })
                    .catch(e => { console.error('Failed to report immediate panic:', e); setIsNavigating(false); });
            }
        });
    }, [navigateToChat, postIncidentContext, status, panicActive]);

    const cancelPanic = useCallback(() => {
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(false);
    }, []);

    const handlePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(true);
        setPanicCountdown(3);
        Vibration.vibrate([0, 200, 100, 200, 100, 200]);
        let count = 3;
        panicTimerRef.current = setInterval(() => {
            count -= 1;
            setPanicCountdown(count);
            if (count <= 0) {
                if (panicTimerRef.current) clearInterval(panicTimerRef.current);
                setStatus('ALERT');
                setPanicActive(false);
                setIsNavigating(true);
                getActiveSessionId().then(async sid => {
                    await audioRecorder.stopChunkedRecording();
                    if (sid) {
                        await postTelemetry(sid, 'custom', { event: 'panic_button' }, dangerScoreRef.current).catch(() => {});
                        await escalateSession(sid, {
                            reason: '911_call',
                            transcript: latestTranscriptRef.current || undefined,
                        }).catch(() => {});
                        await endMonitoringSession(sid, 'panic');
                        resolvedSidRef.current = null;
                    }
                    await call911(sid);
                    if (mountedRef.current) {
                        navigation.dispatch(state => {
                            const routes = [
                                ...state.routes.slice(0, Math.max(1, state.routes.length - 2)),
                                { name: 'EmergencyActive' as const, params: { sessionId: sid ?? null, fromScreen: 'ShiftMode' as const, locationOverride } },
                            ];
                            return CommonActions.reset({ ...state, routes, index: routes.length - 1 });
                        });
                    }
                });
            }
        }, 1000);
    }, [navigateToChat, status, panicActive]);

    const handleDeactivate = useCallback(() => {
        Alert.alert(
            'Deactivate Safe Mode',
            'Check-in monitoring will be disabled. Are you sure?',
            [
                { text: 'Stay Active', style: 'cancel' },
                {
                    text: 'Deactivate',
                    style: 'destructive',
                    onPress: async () => {
                        const sid = currentSessionId || (await getActiveSessionId());
                        console.log('Deactivating safe mode', sid);
                        await audioRecorder.stopChunkedRecording();
                        if (sid) {
                            await endMonitoringSession(sid, 'manual');
                            resolvedSidRef.current = null;
                        }
                        navigation.goBack();
                    },
                },
            ]
        );
    }, [currentSessionId, navigation]);

    // ── Helpers ───────────────────────────────────────────
    const formatTime = (seconds: number) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    };

    const progress = countdown / checkInInterval;
    const ringColor =
        status === 'ALERT' ? '#ef4444' :
            status === 'CHECK_IN_DUE' ? '#f97316' :
                progress > 0.5 ? '#f59e0b' : '#f97316';

    // 100 = safest (green), 1 = most dangerous (red)
    const scoreColor =
        dangerScore >= 76 ? '#10b981' :
            dangerScore >= 51 ? '#eab308' :
                dangerScore >= 26 ? '#f97316' :
                    '#ef4444';

    const scoreLabel =
        dangerScore >= 76 ? 'CLEAR' :
            dangerScore >= 51 ? 'MODERATE' :
                dangerScore >= 26 ? 'ELEVATED' :
                    'HIGH RISK';

    // trendUp now means score going UP = becoming safer
    const trendUp = dangerScore > prevDangerScore;
    const trendDown = dangerScore < prevDangerScore;

    const adjustScore = (delta: number) => {
        applyScoreDelta(delta, 'Manual adjustment');
    };

    // ── Gauge drag callbacks (updated every render so PanResponder has fresh state) ──
    applyDragScoreRef.current = (pageX: number, pageY: number) => {
        const dx = pageX - gaugePageXRef.current - GAUGE_RADIUS;
        const dy = GAUGE_RADIUS - (pageY - gaugePageYRef.current); // flip y; center is at bottom
        const angleDeg = Math.atan2(dy, dx) * (180 / Math.PI);
        if (angleDeg < 0 || angleDeg > 180) return; // outside top semicircle
        const targetScore = Math.min(100, Math.max(1, Math.round((1 - angleDeg / 180) * 100)));
        dangerScoreRef.current = targetScore;
        dangerScoreAnim.setValue(targetScore); // instant visual update during drag
        setDangerScore(targetScore);
    };

    onDragReleaseRef.current = () => {
        const score = dangerScoreRef.current;
        const startScore = dragStartScoreRef.current;
        if (score === startScore) return;
        setPrevDangerScore(startScore);
        setLastScoreReason('Manual drag');
        Vibration.vibrate(score < startScore ? 40 : [0, 80, 60, 80]);
        getActiveSessionId().then(sid => {
            if (sid) postTelemetry(sid, 'custom', { event: 'safe_score_update', label: 'drag' }, score);
        });
    };

    // ── Panic Countdown Overlay ────────────────────────────
    if (isNavigating) {
        return (
            <View style={[styles.container, { backgroundColor: colors.bgTertiary }]}>
                <StatusBar barStyle={colors.statusBar} />
                <View style={styles.overlayContainer}>
                    {[wave1, wave2, wave3].map((anim, i) => (
                        <Animated.View
                            key={i}
                            pointerEvents="none"
                            style={[styles.shockwaveRing, {
                                borderColor: '#f97316',
                                opacity: anim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.5, 0] }),
                                transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 3] }) }],
                            }]}
                        />
                    ))}
                    <Animated.View style={[styles.overlayCircle, { backgroundColor: '#f97316', transform: [{ scale: pulseAnim }] }]}>
                        <ActivityIndicator size="large" color="#fff" />
                    </Animated.View>
                    <Text style={[styles.overlayTitle, { color: '#f97316' }]}>CONNECTING</Text>
                    <Text style={styles.overlaySubtitle}>Reaching monitoring center…</Text>
                </View>
            </View>
        );
    }

    if (panicActive) {
        return (
            <View style={[styles.container, { backgroundColor: colors.bg }]}>
                <StatusBar barStyle={colors.statusBar} />
                <View style={styles.overlayContainer}>
                    {[wave1, wave2, wave3].map((anim, i) => (
                        <Animated.View
                            key={i}
                            pointerEvents="none"
                            style={[styles.shockwaveRing, {
                                borderColor: '#ef4444',
                                opacity: anim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.6, 0] }),
                                transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 3] }) }],
                            }]}
                        />
                    ))}
                    <Animated.View style={[styles.overlayCircle, { backgroundColor: '#ef4444', transform: [{ scale: pulseAnim }] }]}>
                        <Text style={styles.overlayCountdown}>{panicCountdown}</Text>
                    </Animated.View>
                    <Text style={[styles.overlayTitle, { color: '#ef4444' }]}>EMERGENCY SOS</Text>
                    <Text style={styles.overlaySubtitle}>Alerting monitoring center</Text>
                    <Text style={styles.overlayDescription}>
                        Your location will be sent to the monitoring center automatically if you do not cancel.
                    </Text>
                    <TouchableOpacity style={styles.cancelPanicBtn} onPress={cancelPanic} activeOpacity={0.8}>
                        <Text style={styles.cancelPanicText}>CANCEL</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={handleDeactivate} style={styles.headerBtn}>
                    <Icon name="arrow-back-ios" size={24} color={colors.textMuted} />
                </TouchableOpacity>
                <View style={{ alignItems: 'center', gap: 2 }}>
                    <View style={styles.modeBadge}>
                        <Animated.View style={[styles.modeBadgeDot, { opacity: ringGlow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }]} />
                        <Text style={styles.modeBadgeText}>SAFE MODE ACTIVE</Text>
                    </View>
                    {locationOverride ? (
                        <Text style={{ fontSize: 10, color: colors.textMuted, letterSpacing: 0.4, marginTop: 2 }} numberOfLines={1}>
                            {locationOverride}
                        </Text>
                    ) : null}
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <FeedbackButton screenName="ShiftMode" />
                    {/* <TouchableOpacity onPress={() => navigation.navigate('Settings')} style={styles.headerBtn}>
                        <Icon name="settings" size={22} color={colors.textMuted} />
                    </TouchableOpacity> */}
                </View>
            </View>

            <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                scrollEnabled={!gaugeScrollLocked}
            >
                {/* ── Danger Score Hero ── */}
                <View style={styles.ringSection}>
                    {/* Safe Score Gauge */}
                    <View
                        ref={gaugeRef}
                        style={styles.gaugeContainer}
                        onLayout={() => {
                            gaugeRef.current?.measure((_, __, ___, ____, px, py) => {
                                gaugePageXRef.current = px;
                                gaugePageYRef.current = py;
                            });
                        }}
                        {...gaugePanResponder.panHandlers}
                    >
                        {/* Clipping wrapper — keeps the arc as a semicircle */}
                        <View style={styles.gaugeClip}>
                            {/* Track Base */}
                            <View style={styles.gaugeTrack} />

                            {/* Dynamic Colored Arc */}
                            <Animated.View style={[
                                styles.gaugeFill,
                                {
                                    borderTopColor: scoreColor,
                                    borderRightColor: scoreColor,
                                    transform: [{
                                        rotate: dangerScoreAnim.interpolate({
                                            inputRange: [0, 100],
                                            outputRange: ['-225deg', '-45deg'],
                                            extrapolate: 'clamp',
                                        })
                                    }]
                                }
                            ]} />
                        </View>

                        {/* Draggable thumb dot */}
                        <Animated.View
                            pointerEvents="none"
                            style={[
                                styles.gaugeThumb,
                                { backgroundColor: scoreColor },
                                {
                                    left: dangerScoreAnim.interpolate({ inputRange: THUMB_INPUT, outputRange: THUMB_X }),
                                    top: dangerScoreAnim.interpolate({ inputRange: THUMB_INPUT, outputRange: THUMB_Y }),
                                },
                            ]}
                        />
                    </View>

                    {/* Values Overlay - positioned below the top arc */}
                    <View style={styles.gaugeContent}>
                        <Text style={styles.ringLabel}>SAFE SCORE</Text>
                        <Text style={[styles.ringValue, { color: scoreColor }]}>{dangerScore}</Text>
                        <View style={[styles.dangerBadge, { backgroundColor: scoreColor + '22', borderColor: scoreColor + '55', marginTop: 4 }]}>
                            <Text style={[styles.dangerBadgeText, { color: scoreColor }]}>{scoreLabel}</Text>
                        </View>
                        {(trendUp || trendDown) && (
                            <View style={styles.dangerTrend}>
                                <Icon name={trendUp ? 'trending-up' : 'trending-down'} size={13} color={trendUp ? '#10b981' : '#ef4444'} />
                                <Text style={[styles.dangerTrendText, { color: trendUp ? '#10b981' : '#ef4444' }]}>
                                    {trendUp ? 'De-escalating' : 'Escalating'}
                                </Text>
                            </View>
                        )}
                    </View>



                    {/* Manual +/- controls */}
                    {/* <View style={[styles.scoreControls, { marginTop: 24 }]}>
                        <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(-5)} activeOpacity={0.7}>
                            <Icon name="remove" size={22} color={colors.textSecondary} />
                        </TouchableOpacity>
                        <Text style={styles.scoreControlsLabel}>Adjust Score</Text>
                        <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(5)} activeOpacity={0.7}>
                            <Icon name="add" size={22} color={colors.textSecondary} />
                        </TouchableOpacity>
                    </View> */}
                </View>

                {/* ── Check-in section (conditional) ── */}
                {checkInEnabled && (
                    <Animated.View style={[
                        styles.safetyCard,
                        (status !== 'OK') && {
                            borderColor: ringGlow.interpolate({
                                inputRange: [0, 1],
                                outputRange: ['#ffffff10', ringColor + '66']
                            }),
                            borderWidth: 1.5,
                        }
                    ]}>
                        {/* Background Progress */}
                        <Animated.View
                            style={[
                                styles.safetyCardProgress,
                                {
                                    width: `${(countdown / checkInInterval * 100)}%` as any,
                                    backgroundColor: ringColor,
                                    opacity: 0.7,
                                }
                            ]}
                        />

                        <View style={styles.safetyCardInner}>
                            <View style={styles.safetyCardLeft}>
                                <Text style={[styles.safetyStatusLabel, { color: ringColor }]}>
                                    NEXT CHECK-IN
                                </Text>
                                <Text style={[styles.safetyTimer, { color: ringColor }]}>
                                    {formatTime(countdown)}
                                </Text>
                            </View>

                            <TouchableOpacity
                                style={[
                                    styles.checkInCircle,
                                    { backgroundColor: status === 'OK' ? '#10b981' : ringColor }
                                ]}
                                onPress={handleCheckIn}
                                activeOpacity={0.8}
                            >
                                <Icon name="refresh" size={22} color="#fff" />
                            </TouchableOpacity>
                        </View>
                    </Animated.View>
                )}

                {/* ── Shift Log ── */}
                <Text style={[styles.sectionTitle, { marginTop: 24 }]}>SAFETY LOG</Text>
                <View style={styles.shiftLogCard}>
                    {/* Pinned listening indicator */}
                    <View style={[styles.shiftLogEntry, styles.shiftLogEntryBorder]}>
                        <Animated.View style={{ opacity: ringGlow.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }}>
                            <Icon name="mic" size={16} color="#7c3aed" />
                        </Animated.View>
                        <View style={styles.shiftLogContent}>
                            <Text style={[styles.shiftLogLabel, { color: '#7c3aed' }]}>Listening · AI voice analysis active</Text>
                            <Text style={styles.shiftLogTime}>Ongoing</Text>
                        </View>
                        <Animated.View style={[styles.listeningDot, { opacity: ringGlow.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }]} />
                    </View>

                    {[...shiftLog].reverse().map((entry, idx) => {
                        const reversedIdx = shiftLog.length - 1 - idx;
                        const isExpanded = expandedVoiceEntries.has(reversedIdx);
                        const isVoice = entry.type === 'voice';
                        const dotColor =
                            entry.type === 'checkin' ? '#10b981' :
                                entry.type === 'missed' ? '#ef4444' :
                                    entry.type === 'alert' ? '#ef4444' :
                                        entry.type === 'voice' ? '#7c3aed' :
                                            '#f59e0b';

                        return (
                            <View key={idx}>
                                {(!isVoice) && (
                                    <TouchableOpacity
                                        key={idx}
                                        activeOpacity={isVoice ? 0.7 : 1}
                                        onPress={isVoice ? () => toggleVoiceEntry(reversedIdx) : undefined}
                                        style={[styles.shiftLogEntry, idx < shiftLog.length - 1 && styles.shiftLogEntryBorder]}
                                    >
                                        {isVoice
                                            ? <Icon name="mic" size={16} color="#7c3aed" style={styles.voiceIcon} />
                                            : <View style={[styles.shiftLogDot, { backgroundColor: dotColor }]} />
                                        }
                                        <View style={styles.shiftLogContent}>
                                            <Text style={styles.shiftLogLabel}>{entry.label}</Text>
                                            {isVoice && entry.transcript && (
                                                <Text style={styles.voiceTranscript} numberOfLines={isExpanded ? undefined : 2}>
                                                    {entry.transcript}
                                                </Text>
                                            )}
                                            <Text style={styles.shiftLogTime}>{entry.time}</Text>
                                        </View>
                                        {isVoice && <Icon name={isExpanded ? 'expand-less' : 'expand-more'} size={18} color="#475569" />}
                                    </TouchableOpacity>
                                )}
                            </View>
                        );
                    })}
                </View>

                <View style={{ height: 48 }} />
            </ScrollView>

            {/* ── Footer Action Bar ── */}
            <View style={styles.sliderBar}>
                <View style={styles.sliderRow}>
                    <HoldButton
                        label="HELP"
                        icon="pan-tool"
                        color="#f97316"
                        width={SLIDER_WIDTH}
                        onComplete={handleImmediatePanic}
                    />
                    <HoldButton
                        label="911"
                        icon="phone"
                        color="#ef4444"
                        width={SLIDER_WIDTH}
                        onComplete={handlePanic}
                    />
                </View>
            </View>

        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bg,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 56,
            paddingHorizontal: 20,
            paddingBottom: 12,
        },
        headerBtn: {
            padding: 8,
            width: 40,
            alignItems: 'center',
        },
        modeBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: '#f59e0b18',
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: 20,
            borderWidth: 1,
            borderColor: '#f59e0b40',
        },
        modeBadgeDot: {
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: '#f59e0b',
        },
        modeBadgeText: {
            fontSize: 11,
            fontWeight: '800',
            color: '#f59e0b',
            letterSpacing: 1.5,
        },
        scrollView: { flex: 1 },
        scrollContent: {
            paddingHorizontal: 20,
            paddingBottom: 140,
        },

        // Gauge section
        ringSection: {
            alignItems: 'center',
            paddingTop: 20,
            paddingBottom: 24,
        },
        gaugeContainer: {
            width: 260,
            height: 150, // extra 20px so thumb at arc endpoints isn't clipped
        },
        gaugeClip: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: 260,
            height: 130,
            overflow: 'hidden',
        },
        gaugeThumb: {
            position: 'absolute',
            width: 16,
            height: 16,
            borderRadius: 8,
            borderWidth: 2.5,
            borderColor: '#fff',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.35,
            shadowRadius: 4,
            elevation: 5,
        },
        gaugeTrack: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: 260,
            height: 260,
            borderRadius: 130,
            borderWidth: 20,
            borderColor: colors.isDark ? colors.bgCard : colors.borderStrong,
            // Shadow so the gauge pops off the page
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: colors.isDark ? 0.4 : 0.12,
            shadowRadius: 12,
            elevation: 6,
        },
        gaugeFill: {
            position: 'absolute',
            top: 0,
            left: 0,
            width: 260,
            height: 260,
            borderRadius: 130,
            borderWidth: 20,
            borderBottomColor: 'transparent',
            borderLeftColor: 'transparent',
        },
        gaugeContent: {
            marginTop: -90,
            alignItems: 'center',
            height: 100, // Provides space beneath the gauge
        },
        ringLabel: {
            fontSize: 10,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 2,
            marginBottom: 4,
        },
        ringValue: {
            fontSize: 46,
            fontWeight: '800',
            fontVariant: ['tabular-nums'],
            letterSpacing: -1,
        },
        ringStatus: {
            fontSize: 12,
            fontWeight: '600',
            marginTop: 4,
            letterSpacing: 0.5,
        },
        lastCheckInText: {
            color: colors.textMuted,
            fontSize: 12,
            marginTop: 24,
        },

        // Safety Status Card (check-in bar)
        safetyCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 14,
            marginTop: 10,
            marginBottom: 24,
            borderWidth: 1.5,
            borderColor: colors.border,
            overflow: 'hidden',
            // Subtle shadow so it lifts off the background
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: colors.isDark ? 0.3 : 0.08,
            shadowRadius: 8,
            elevation: 3,
        },
        safetyCardProgress: {
            position: 'absolute',
            bottom: 0,
            left: 0,
            height: 3,
        },
        safetyCardInner: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 12,
            paddingLeft: 20,
            paddingRight: 12,
        },
        safetyCardLeft: {
            gap: 1,
        },
        safetyStatusLabel: {
            fontSize: 10,
            fontWeight: '700',
            letterSpacing: 1.2,
        },
        safetyTimer: {
            fontSize: 22,
            fontWeight: '700',
            fontVariant: ['tabular-nums'],
        },
        checkInCircle: {
            width: 36,
            height: 36,
            borderRadius: 18,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: 0.25,
            shadowRadius: 6,
            elevation: 4,
        },

        // Section title
        sectionTitle: {
            fontSize: 11,
            fontWeight: '700',
            color: colors.textMuted,
            letterSpacing: 2,
            marginBottom: 10,
        },

        // Danger Score card
        dangerCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 14,
            padding: 12,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
            marginBottom: 16,
        },
        dangerLeft: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
        },
        dangerNumber: {
            fontSize: 34,
            fontWeight: '800',
            fontVariant: ['tabular-nums'],
            letterSpacing: -1,
            width: 50,
            textAlign: 'center',
        },
        dangerMeta: {
            flex: 1,
            gap: 6,
        },
        dangerBadge: {
            alignSelf: 'center',
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 20,
            borderWidth: 1,
        },
        dangerBadgeText: {
            fontSize: 10,
            fontWeight: '800',
            letterSpacing: 1.2,
        },
        dangerTrend: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginTop: 5,

        },
        dangerTrendText: {
            fontSize: 11,
            fontWeight: '600',
        },
        dangerBarWrap: {
            width: 210,
            marginTop: 30,
            gap: 4,
        },
        dangerBarTrack: {
            height: 8,
            backgroundColor: colors.isDark ? colors.bg : colors.borderStrong,
            borderRadius: 4,
            overflow: 'hidden',
            // Shadow gives the progress bar depth
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: colors.isDark ? 0.35 : 0.12,
            shadowRadius: 4,
            elevation: 2,
        },
        dangerBarFill: {
            height: '100%',
            borderRadius: 4,
            // Glow on the fill itself
            shadowColor: '#f97316',
            shadowOffset: { width: 0, height: 0 },
            shadowOpacity: 0.5,
            shadowRadius: 6,
        },
        dangerBarTicks: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: 6,
            flexDirection: 'row',
        },
        dangerBarTick: {
            position: 'absolute',
            width: 1,
            height: 8,
            backgroundColor: colors.isDark ? colors.bg : colors.bgCard,
            opacity: 0.6,
        },
        dangerBarLabels: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: 2,
        },
        dangerBarLabelText: {
            fontSize: 10,
            color: colors.textMuted,
        },
        dangerAiNote: {
            fontSize: 10,
            color: colors.textMuted,
            marginTop: 4,
            textAlign: 'right',
        },

        // Shift log
        shiftLogCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: colors.borderSubtle,
        },
        shiftLogEntry: {
            flexDirection: 'row',
            alignItems: 'center',
            padding: 14,
            gap: 12,
        },
        shiftLogEntryBorder: {
            borderBottomWidth: 1,
            borderBottomColor: colors.borderSubtle,
        },
        shiftLogDot: {
            width: 10,
            height: 10,
            borderRadius: 5,
        },
        listeningDot: {
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: '#7c3aed',
        },
        shiftLogContent: { flex: 1 },
        shiftLogLabel: {
            fontSize: 13,
            color: colors.text,
            fontWeight: '500',
        },
        shiftLogTime: {
            fontSize: 11,
            color: colors.textMuted,
            marginTop: 2,
        },
        voiceIcon: {
            marginRight: 2,
        },

        // ── Panic Overlay ──
        overlayContainer: {
            flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40,
        },
        shockwaveRing: {
            position: 'absolute', width: 160, height: 160, borderRadius: 80, borderWidth: 2,
        },
        overlayCircle: {
            width: 160, height: 160, borderRadius: 80,
            alignItems: 'center', justifyContent: 'center', marginBottom: 30,
        },
        overlayCountdown: { fontSize: 64, fontWeight: '900', color: colors.text },
        overlayTitle: { fontSize: 22, fontWeight: '900', letterSpacing: 2, marginBottom: 6 },
        overlaySubtitle: { fontSize: 16, color: colors.textSecondary, marginBottom: 16 },
        overlayDescription: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, marginBottom: 32 },
        cancelPanicBtn: { paddingVertical: 18, paddingHorizontal: 60, borderRadius: 14, borderWidth: 2, borderColor: colors.borderStrong },
        cancelPanicText: { fontSize: 16, fontWeight: '800', color: colors.text, letterSpacing: 2 },

        voiceTranscript: {
            fontSize: 12,
            color: colors.textSecondary,
            marginTop: 3,
            marginBottom: 2,
            fontStyle: 'italic',
        },

        // Score +/- controls
        scoreControls: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 20,
            marginTop: 16,
        },
        scoreBtn: {
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: colors.bgCard,
            borderWidth: 1,
            borderColor: colors.border,
            alignItems: 'center',
            justifyContent: 'center',
        },
        scoreControlsLabel: {
            fontSize: 11,
            fontWeight: '600',
            color: colors.textMuted,
            letterSpacing: 1,
        },


        // Two-button action row
        sliderBar: {
            paddingHorizontal: 20,
            paddingTop: 12,
            paddingBottom: 32,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
            backgroundColor: colors.bg,
        },
        sliderRow: {
            flexDirection: 'row',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'center',
        },
        assistanceBtn: {
            flex: 1,
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingVertical: 18,
            borderRadius: 16,
            backgroundColor: '#f97316',
            borderWidth: 2,
            borderColor: '#ffffff30',
        },
        assistanceBtnText: {
            fontSize: 11,
            fontWeight: '800',
            color: '#ffffff',
            letterSpacing: 1,
            textAlign: 'center',
        },
        sosBtn: {
            flex: 1,
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingVertical: 18,
            borderRadius: 16,
            backgroundColor: colors.bgCard,
            borderWidth: 1,
            borderColor: `${colors.accentRed}30`,
        },
        sosBtnText: {
            fontSize: 11,
            fontWeight: '800',
            color: '#ef4444',
            letterSpacing: 1,
            textAlign: 'center',
        },

        // SOS Card (kept for reference)
        sosCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 18,
            borderWidth: 1,
            borderColor: '#ef444430',
            gap: 14,
        },
        sosCardText: { flex: 1 },
        sosCardTitle: {
            fontSize: 15,
            fontWeight: '800',
            color: '#ef4444',
            letterSpacing: 0.5,
            marginBottom: 3,
        },
        sosCardSub: {
            fontSize: 12,
            color: colors.textMuted,
        },
    });
}
