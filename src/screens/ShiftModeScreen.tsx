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
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
    startMonitoringSession,
    checkInSession,
    endMonitoringSession,
    getActiveSessionId,
    postTelemetry,
} from '../utils/monitoringService';
import { createIncident } from '../utils/incidentApi';
import { getBackgroundListener } from '../utils/BackgroundListener';
import { getCheckInEnabled } from '../utils/storage';
import { audioRecorder } from '../utils/audioRecorder';
import { call911 } from '../utils/emergencyCall';
import SwipeSlider from '../components/SwipeSlider';
import { useTheme } from '../contexts/ThemeContext';

const { width: SCREEN_WIDTH } = require('react-native').Dimensions.get('window') as { width: number; height: number };
// 20px horizontal padding on each side, 8px gap between the two sliders
const SLIDER_WIDTH = Math.floor((SCREEN_WIDTH - 40 - 8) / 2);

type RootStackParamList = {
    LoneWorker: undefined;
    ShiftMode: { sessionId: string | null; checkInInterval: number };
    Settings: undefined;
    Timeline: { category: any; incidentId: string; incidentNumber: string; initialTimeline: any[]; triggerSource?: 'slider' | 'immediate' };
};

type Props = NativeStackScreenProps<RootStackParamList, 'ShiftMode'>;

type LogEntry = {
    time: string;
    label: string;
    type: 'start' | 'checkin' | 'missed' | 'alert' | 'voice';
    transcript?: string;
};

export default function ShiftModeScreen({ route, navigation }: Props) {
    const { sessionId, checkInInterval } = route.params;
    const isFocused = useIsFocused();
    const mountedRef = useRef(true);
    const [currentSessionId, setCurrentSessionId] = useState<string | null>(sessionId);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [countdown, setCountdown] = useState(checkInInterval);
    const [status, setStatus] = useState<'OK' | 'CHECK_IN_DUE' | 'ALERT'>('OK');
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
    const [panicCountdown, setPanicCountdown] = useState(5);
    const panicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [checkInEnabled, setCheckInEnabled] = useState(true);

    useEffect(() => {
        return () => { mountedRef.current = false; };
    }, []);

    useEffect(() => {
        getCheckInEnabled().then(setCheckInEnabled);
    }, []);

    // ── Danger Score ──────────────────────────────────────
    const [dangerScore, setDangerScore] = useState(85);
    const [prevDangerScore, setPrevDangerScore] = useState(85);
    const dangerScoreAnim = useRef(new Animated.Value(85)).current;
    const dangerTrendAnim = useRef(new Animated.Value(0)).current;
    const [lastScoreReason, setLastScoreReason] = useState<string | null>(null);
    const scoreIncidentFiredRef = useRef(false);
    // Ref so async callbacks always read the current score without stale closure issues
    const dangerScoreRef = useRef(85);
    // Ref so applyScoreDelta can call navigateToChat without a forward-reference error
    const navigateToChatRef = useRef<(id: string, incidentNumber: string, category: any, source?: 'slider' | 'immediate') => void>(() => { });

    const applyScoreDelta = useCallback((delta: number, label: string) => {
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

            // Trigger incident if score drops below 25 for the first time
            if (next < 25 && !scoreIncidentFiredRef.current) {
                scoreIncidentFiredRef.current = true;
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
                        // Pass next as safeScore so the backend receives safe_score + safe_score_band
                        // at the top level of the telemetry request (spec requirement).
                        const res = await postTelemetry(sid, 'custom', { event: 'safe_score_critical' }, next);
                        if (res?.escalated) {
                            escalated = true;
                            const id = res.incident_id || 'UNKNOWN';
                            const num = res.incident_number || id;
                            if (id !== 'UNKNOWN' && mountedRef.current) navigateToChatRef.current(id, num, 'generic', 'immediate');
                        }
                        await endMonitoringSession(sid, 'panic');
                    }
                    if (!escalated) {
                        createIncident({ emergency_type: 'generic', trigger_source: 'ai_detected' })
                            .then(({ id, incident_number }) => { if (mountedRef.current) navigateToChatRef.current(id, incident_number, 'generic', 'immediate'); })
                            .catch(e => console.error('[ShiftMode] Failed to create score incident:', e));
                    }
                });
            }

            // Report every score change to the backend in real time
            getActiveSessionId().then(sid => {
                if (sid) postTelemetry(sid, 'custom', { event: 'safe_score_update', delta, label }, next);
            });

            return next;
        });
        Vibration.vibrate(delta > 0 ? [0, 80, 60, 80] : 40);
    }, [dangerScoreAnim, dangerTrendAnim]);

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

    // ── Background Listener ───────────────────────────────
    useEffect(() => {
        const listener = getBackgroundListener();
        if (!isFocused) {
            void listener.stop();
            return;
        }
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
                const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setShiftLog(log => {
                    const last = log[log.length - 1];
                    if (last?.type === 'voice') {
                        return [...log.slice(0, -1), { ...last, transcript: text, time: now }];
                    }
                    return [...log, { time: now, label: 'AI: Voice transcript', type: 'voice', transcript: text }];
                });
            },
            // Score change from keyword detection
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
            },
        );
        return () => { void listener.stop(); };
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
                sid = await startMonitoringSession(checkInActive ? checkInInterval : null, {});
                console.log('[ShiftMode] New monitoring session started:', sid);
            } else {
                console.log('[ShiftMode] Resuming existing session:', sid);
            }
            if (!mountedRef.current || !sid) return;
            resolvedSidRef.current = sid;
            setCurrentSessionId(sid);
            // Post the initial safe score immediately so the backend has it from session open
            postTelemetry(sid, 'custom', { event: 'session_open' }, dangerScoreRef.current).catch(() => { });
            audioRecorder.startChunkedRecording(sid).catch(e =>
                console.warn('[ShiftMode] Audio recording failed to start:', e)
            );
        };

        init();

        return () => {
            audioRecorder.stopChunkedRecording().catch(() => { });
            if (resolvedSidRef.current) {
                endMonitoringSession(resolvedSidRef.current, 'manual').catch(() => { });
            }
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Countdown timer ───────────────────────────────────
    useEffect(() => {
        if (!isFocused) return;

        const timer = setInterval(() => {
            setCountdown(prev => {
                if (prev <= 1) {
                    setStatus('ALERT');
                    Vibration.vibrate([0, 500, 200, 500, 200, 500]);
                    const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                    setShiftLog(log => [
                        ...log,
                        { time: now, label: 'Missed check-in — monitoring center notified', type: 'missed' },
                    ]);
                    Alert.alert(
                        'Check-In Missed',
                        'You missed your scheduled check-in. Monitoring center has been notified.',
                        [{ text: 'OK' }]
                    );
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
    }, [checkInInterval, CHECK_IN_WARNING, status, isFocused]);

    // ── Actions ───────────────────────────────────────────
    const handleCheckIn = useCallback(async () => {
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
    }, [currentSessionId, checkInInterval]);

    const navigateToChat = useCallback((id: string, incidentNumber: string, category: any, source: 'slider' | 'immediate' = 'slider') => {
        navigation.navigate('Timeline', { incidentId: id, incidentNumber, category: category, initialTimeline: [], triggerSource: source });
    }, [navigation]);
    navigateToChatRef.current = navigateToChat;

    const handleImmediatePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        setStatus('ALERT');
        Vibration.vibrate([0, 500, 200, 500]);
        getActiveSessionId().then(async sid => {
            let escalated = false;
            await audioRecorder.stopChunkedRecording();
            if (sid) {
                const res = await postTelemetry(sid, 'custom', { event: 'panic_button_immediate' }, dangerScoreRef.current);
                if (res?.escalated) {
                    escalated = true;
                    const id = res.incident_id || 'UNKNOWN';
                    if (id !== 'UNKNOWN') navigateToChat(id, 'generic', 'immediate');
                }
                await call911(sid);
                await endMonitoringSession(sid, 'panic');
            }
            if (!escalated) {
                createIncident({ emergency_type: 'generic', trigger_source: 'ui_button' })
                    .then(({ id, incident_number }) => { navigateToChat(id, incident_number, 'generic', 'immediate'); })
                    .catch(e => console.error('Failed to report immediate panic:', e));
            }
        });
    }, [navigateToChat, status, panicActive]);

    const cancelPanic = useCallback(() => {
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(false);
    }, []);

    const handlePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(true);
        setPanicCountdown(5);
        Vibration.vibrate([0, 200, 100, 200, 100, 200]);
        let count = 5;
        panicTimerRef.current = setInterval(() => {
            count -= 1;
            setPanicCountdown(count);
            if (count <= 0) {
                if (panicTimerRef.current) clearInterval(panicTimerRef.current);
                setStatus('ALERT');
                getActiveSessionId().then(async sid => {
                    let escalated = false;
                    await audioRecorder.stopChunkedRecording();
                    await call911(sid);
                    if (sid) {
                        const res = await postTelemetry(sid, 'custom', { event: 'panic_button' }, dangerScoreRef.current);
                        if (res?.escalated) {
                            escalated = true;
                        }
                        await endMonitoringSession(sid, 'panic');
                    }
                    if (!escalated) {
                        createIncident({ emergency_type: 'generic', trigger_source: 'ui_button' })
                            .catch(e => console.error('Failed to report manual panic:', e));
                    }
                });
                setPanicActive(false);
            }
        }, 1000);
    }, [navigateToChat, status, panicActive]);

    const handleDeactivate = useCallback(() => {
        Alert.alert(
            'Deactivate High-Risk Mode',
            'Check-in monitoring will be disabled. Are you sure?',
            [
                { text: 'Stay Active', style: 'cancel' },
                {
                    text: 'Deactivate',
                    style: 'destructive',
                    onPress: async () => {
                        const sid = currentSessionId || (await getActiveSessionId());
                        console.log('Deactivating high-risk mode', sid);
                        await audioRecorder.stopChunkedRecording();
                        if (sid) await endMonitoringSession(sid, 'manual');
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
        dangerScore >= 80 ? '#10b981' :
            dangerScore >= 60 ? '#eab308' :
                dangerScore >= 30 ? '#f97316' :
                    '#ef4444';

    const scoreLabel =
        dangerScore >= 80 ? 'CLEAR' :
            dangerScore >= 60 ? 'MODERATE' :
                dangerScore >= 30 ? 'ELEVATED' :
                    'HIGH RISK';

    // trendUp now means score going UP = becoming safer
    const trendUp = dangerScore > prevDangerScore;
    const trendDown = dangerScore < prevDangerScore;

    const adjustScore = (delta: number) => {
        applyScoreDelta(delta, 'Manual adjustment');
    };

    // ── Panic Countdown Overlay ────────────────────────────
    if (panicActive) {
        return (
            <View style={[styles.container, { backgroundColor: '#080000' }]}>
                <StatusBar barStyle="light-content" />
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
                <View style={styles.modeBadge}>
                    <Animated.View style={[styles.modeBadgeDot, { opacity: ringGlow.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }]} />
                    <Text style={styles.modeBadgeText}>SAFE MODE ACTIVE</Text>
                </View>
                <TouchableOpacity onPress={() => navigation.navigate('Settings')} style={styles.headerBtn}>
                    <Icon name="settings" size={22} color={colors.textMuted} />
                </TouchableOpacity>
            </View>

            <ScrollView
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
            >
                {/* ── Danger Score Hero ── */}
                <View style={styles.ringSection}>
                    {/* Safe Score Gauge */}
                    <View style={styles.gaugeContainer}>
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
                    <View style={[styles.scoreControls, { marginTop: 24 }]}>
                        <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(-5)} activeOpacity={0.7}>
                            <Icon name="remove" size={22} color={colors.textSecondary} />
                        </TouchableOpacity>
                        <Text style={styles.scoreControlsLabel}>Adjust Score</Text>
                        <TouchableOpacity style={styles.scoreBtn} onPress={() => adjustScore(5)} activeOpacity={0.7}>
                            <Icon name="add" size={22} color={colors.textSecondary} />
                        </TouchableOpacity>
                    </View>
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
                                <Icon name="check" size={22} color="#fff" />
                            </TouchableOpacity>
                        </View>
                    </Animated.View>
                )}

                {/* ── Swipe Action Row ── */}
                <View style={styles.sliderRow}>
                    <SwipeSlider
                        label="URGENT HELP"
                        icon="pan-tool"
                        color="#f97316"
                        width={SLIDER_WIDTH}
                        onSwipeComplete={handleImmediatePanic}
                    />
                    <SwipeSlider
                        label="CALL 911"
                        icon="phone"
                        color="#ef4444"
                        width={SLIDER_WIDTH}
                        onSwipeComplete={handlePanic}
                    />
                </View>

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
        paddingBottom: 20,
    },

    // Gauge section
    ringSection: {
        alignItems: 'center',
        paddingTop: 32,
        paddingBottom: 24,
    },
    gaugeContainer: {
        width: 260,
        height: 130,
        overflow: 'hidden',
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
        marginTop: -60,
        alignItems: 'center',
        height: 100, // Provides space beneath the gauge
    },
    ringLabel: {
        fontSize: 10,
        fontWeight: '700',
        color: '#64748b',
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
        marginBottom: 24,
        borderWidth: 1.5,
        borderColor: colors.border,
        overflow: 'hidden',
        position: 'relative',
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
    overlayCountdown: { fontSize: 64, fontWeight: '900', color: '#fff' },
    overlayTitle: { fontSize: 22, fontWeight: '900', letterSpacing: 2, marginBottom: 6 },
    overlaySubtitle: { fontSize: 16, color: '#cbd5e1', marginBottom: 16 },
    overlayDescription: { fontSize: 13, color: '#64748b', textAlign: 'center', lineHeight: 20, marginBottom: 32 },
    cancelPanicBtn: { paddingVertical: 18, paddingHorizontal: 60, borderRadius: 14, borderWidth: 2, borderColor: '#ffffff33' },
    cancelPanicText: { fontSize: 16, fontWeight: '800', color: '#fff', letterSpacing: 2 },

    voiceTranscript: {
        fontSize: 12,
        color: '#94a3b8',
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
    sliderRow: {
        flexDirection: 'row',
        gap: 8,
        marginBottom: 10,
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
        backgroundColor: '#1e293b',
        borderWidth: 1,
        borderColor: '#ef444430',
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
        backgroundColor: '#1e293b',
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
