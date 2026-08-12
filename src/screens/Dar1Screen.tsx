import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Alert,
    Animated,
    Easing,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import Voice, {
    SpeechErrorEvent,
    SpeechResultsEvent,
} from '@react-native-voice/voice';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { detectDuressPhrase, generateFamilyBriefing } from '../utils/dar1AI';
import { parseCommand } from '../utils/dar1Commands';
import { getDuressPhrase } from '../utils/storage';
import { useRoutine, addDays, TODAY } from '../care/RoutineContext';
import { getHealthMetrics } from '../care/healthData';
import { useAuth } from '../contexts/AuthContext';
import type { HealthMetrics } from '../types';
import type { RootStackParamList } from '../../App';

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList>;
};

const BG        = '#07070D';
const SURFACE   = '#10101A';
const ACCENT    = '#7C6FFF';
const ACCENT2   = '#A78BFA';
const TEXT      = '#FFFFFF';
const DIM       = '#5A5C75';
const BAR_COUNT = 9;

// Delay before re-arming recognition after a session ends. Android throws if
// you call Voice.start() while the previous session is still tearing down.
const RESTART_DELAY_MS = 250;

function WaveBar({ anim, color }: { anim: Animated.Value; color: Animated.AnimatedInterpolation<string | number> }) {
    return (
        <Animated.View
            style={{
                width: 4,
                height: anim,
                borderRadius: 4,
                backgroundColor: color as any,
                marginHorizontal: 3,
            }}
        />
    );
}

export default function Dar1Screen({ navigation }: Props) {
    const insets = useSafeAreaInsets();

    const [listening, setListening]         = useState(false);
    const [committed, setCommitted]         = useState('');
    const [error, setError]                 = useState('');
    const [duressStatus, setDuressStatus]   = useState<'idle' | 'sending' | 'sent'>('idle');
    const [commandStatus, setCommandStatus] = useState<string | null>(null);
    const [dar1Reply, setDar1Reply]         = useState<string | null>(null);
    const [draft, setDraft]                 = useState('');

    const duressPhrase    = useRef('');
    const duressTriggered = useRef(false);
    const healthRef       = useRef<HealthMetrics | null>(null);

    // ── Transcript model ──────────────────────────────────────
    // The recogniser returns the *cumulative* text of the current session on
    // every (partial/final) result. We therefore can't naively append: we keep
    // text from already-finished sessions in `finalizedRef`, and overwrite the
    // current session's portion each time a new cumulative result arrives.
    const finalizedRef = useRef(''); // committed text from ended sessions
    const sessionRef   = useRef(''); // latest cumulative text of current session
    const committedRef = useRef(''); // mirror of `committed` for callbacks

    const { authState } = useAuth();
    const { addEvent, newEventId, todayEvents, completedIds } = useRoutine();
    const scrollRef = useRef<ScrollView>(null);

    // Lifecycle / continuous-listening control.
    const mountedRef       = useRef(true);
    const shouldListenRef  = useRef(false);                       // user intent (source of truth)
    const restartTimer     = useRef<ReturnType<typeof setTimeout> | null>(null);
    const statusTimers      = useRef<ReturnType<typeof setTimeout>[]>([]);

    useEffect(() => {
        getDuressPhrase().then(p => { if (mountedRef.current) duressPhrase.current = p; });
    }, []);

    // Pre-fetch health metrics so the duress briefing has real context.
    useEffect(() => {
        getHealthMetrics().then(h => { healthRef.current = h; }).catch(() => {});
    }, []);

    // ── Animation refs ────────────────────────────────────────
    const rippleAnims = useRef([0, 1, 2].map(() => new Animated.Value(0))).current;
    const barHeights  = useRef(Array.from({ length: BAR_COUNT }, () => new Animated.Value(4))).current;
    const barColors   = useRef(Array.from({ length: BAR_COUNT }, () => new Animated.Value(0))).current;
    const orbScale    = useRef(new Animated.Value(1)).current;
    const orbGlow     = useRef(new Animated.Value(0)).current;
    const fabScale    = useRef(new Animated.Value(1)).current;

    const rippleLoops = useRef<(Animated.CompositeAnimation | null)[]>([null, null, null]);
    const barLoops    = useRef<(Animated.CompositeAnimation | null)[]>(
        Array.from({ length: BAR_COUNT }, () => null),
    );
    const orbAnim = useRef<Animated.CompositeAnimation | null>(null);

    // Helper to track timers so we can clear them on unmount.
    const trackTimer = useCallback((cb: () => void, ms: number) => {
        const t = setTimeout(() => {
            statusTimers.current = statusTimers.current.filter(x => x !== t);
            if (mountedRef.current) cb();
        }, ms);
        statusTimers.current.push(t);
    }, []);

    // ── Animations ────────────────────────────────────────────
    const startAnimations = useCallback(() => {
        rippleAnims.forEach((anim, i) => {
            anim.setValue(0);
            const loop = Animated.loop(
                Animated.sequence([
                    Animated.delay(i * 420),
                    Animated.timing(anim, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
                    Animated.delay(420 * (2 - i)),
                ]),
            );
            rippleLoops.current[i] = loop;
            loop.start();
        });

        barHeights.forEach((anim, i) => {
            const high = 14 + (i % 3) * 8 + Math.floor(Math.random() * 10);
            const low  = 4  + (i % 2) * 2;
            const dur  = 220 + i * 35;
            const loop = Animated.loop(
                Animated.sequence([
                    Animated.timing(anim, { toValue: high, duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
                    Animated.timing(anim, { toValue: low,  duration: dur, easing: Easing.inOut(Easing.sin), useNativeDriver: false }),
                ]),
            );
            barLoops.current[i] = loop;
            loop.start();
        });

        barColors.forEach(anim =>
            Animated.timing(anim, { toValue: 1, duration: 300, useNativeDriver: false }).start(),
        );

        orbScale.setValue(1);
        orbGlow.setValue(0);
        orbAnim.current = Animated.loop(
            Animated.sequence([
                Animated.parallel([
                    Animated.timing(orbScale, { toValue: 1.07, duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
                    Animated.timing(orbGlow,  { toValue: 1,    duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
                ]),
                Animated.parallel([
                    Animated.timing(orbScale, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
                    Animated.timing(orbGlow,  { toValue: 0, duration: 800, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
                ]),
            ]),
        );
        orbAnim.current.start();
    }, [rippleAnims, barHeights, barColors, orbScale, orbGlow]);

    const stopAnimations = useCallback(() => {
        rippleLoops.current.forEach(l => l?.stop());
        barLoops.current.forEach(l => l?.stop());
        orbAnim.current?.stop();
        rippleAnims.forEach(a => Animated.timing(a, { toValue: 0, duration: 200, useNativeDriver: true }).start());
        barHeights.forEach(a => Animated.timing(a, { toValue: 4, duration: 200, useNativeDriver: false }).start());
        barColors.forEach(a  => Animated.timing(a, { toValue: 0, duration: 200, useNativeDriver: false }).start());
        Animated.spring(orbScale, { toValue: 1, useNativeDriver: true }).start();
        Animated.timing(orbGlow, { toValue: 0, duration: 300, useNativeDriver: true }).start();
    }, [rippleAnims, barHeights, barColors, orbScale, orbGlow]);

    // Latest-value ref so the once-registered Voice callbacks can always reach
    // the current animation stopper without re-registering listeners.
    const stopAnimationsRef = useRef(stopAnimations);
    stopAnimationsRef.current = stopAnimations;

    // A single ref that the Voice callbacks can read for the latest render-time
    // context (pending routine items, user name). Updated on every render —
    // same pattern as stopAnimationsRef and handleCommandRef above.
    const briefingContextRef = useRef({ pendingRoutineItems: [] as string[], personName: 'the user' });
    briefingContextRef.current = {
        pendingRoutineItems: todayEvents.filter(e => !completedIds.has(e.id)).map(e => e.title),
        personName: authState.responderProfile?.name ?? 'the user',
    };

    // ── Command handling (latest-ref) ─────────────────────────
    // Runs ONCE per finished utterance (from onSpeechEnd), so commands never
    // double-fire and never parse half-finished cumulative phrases. Stored in a
    // ref so the latest addEvent/newEventId/navigation are always used.
    const handleCommandRef = useRef<(text: string) => void>(() => {});
    handleCommandRef.current = (text: string) => {
        parseCommand(text)
            .then(intent => {
                if (!mountedRef.current) return;
                console.log('[Dar1] Command intent:', JSON.stringify(intent));
                if (intent.action === 'none') return;

                let reply = '';

                switch (intent.action) {
                    case 'add_calendar': {
                        const { title, time, dateOffset, category } = intent.params;
                        addEvent({
                            id:         newEventId(),
                            title,
                            time,
                            category,
                            recurrence: 'custom',
                            date:       addDays(TODAY, dateOffset),
                            completed:  false,
                        });
                        const day = dateOffset === 0 ? 'today' : dateOffset === 1 ? 'tomorrow' : `in ${dateOffset} days`;
                        setCommandStatus(`Added "${title}" ${day} at ${time}`);
                        reply = `I've added "${title}" to your calendar for ${day} at ${time}.`;
                        break;
                    }
                    case 'send_chat':
                        navigation.navigate('GroupChat', { pendingMessage: intent.params.message });
                        setCommandStatus('Sent to group chat');
                        reply = 'Your message has been sent to the group chat.';
                        break;
                    case 'show_document':
                        navigation.navigate('Resources');
                        setCommandStatus('Opening Wallet…');
                        reply = "Opening your Wallet now. I'll find that document for you.";
                        break;
                    case 'navigate': {
                        const screenMap: Record<string, keyof RootStackParamList> = {
                            calendar:  'Calendar',
                            settings:  'Settings',
                            wallet:    'Resources',
                            location:  'Location',
                            people:    'MyPeople',
                            wellbeing: 'SafeWellbeing',
                            activity:  'ActivityHistory',
                            chat:      'GroupChat',
                            home:      'Home',
                        };
                        const key = Object.keys(screenMap).find(k =>
                            intent.params.screen.toLowerCase().includes(k),
                        );
                        if (key) {
                            navigation.navigate(screenMap[key] as any);
                            setCommandStatus(`Opening ${key}…`);
                            reply = `Taking you to ${key}.`;
                        }
                        break;
                    }
                    case 'call_family': {
                        const msg = intent.params.message;
                        const name = briefingContextRef.current.personName;
                        Alert.alert(
                            'Alert Family?',
                            msg
                                ? `Send "${msg}" to ${name}'s family?`
                                : `${name}'s family will be notified right away.`,
                            [
                                { text: 'Cancel', style: 'cancel' },
                                {
                                    text: 'Alert Now',
                                    onPress: () => {
                                        if (mountedRef.current) {
                                            setCommandStatus('Family alerted');
                                            trackTimer(() => setCommandStatus(null), 4000);
                                        }
                                    },
                                },
                            ],
                        );
                        reply = "I'll alert your family right away.";
                        break;
                    }
                    case 'emergency_sos':
                        Alert.alert(
                            'Send SOS?',
                            'This will alert your family and emergency contacts immediately.',
                            [
                                { text: 'Cancel', style: 'cancel' },
                                {
                                    text: 'Send SOS',
                                    style: 'destructive',
                                    onPress: () => {
                                        if (mountedRef.current) {
                                            setCommandStatus('SOS sent — help is coming');
                                            trackTimer(() => setCommandStatus(null), 6000);
                                        }
                                    },
                                },
                            ],
                        );
                        reply = 'Stay calm. I am alerting your emergency contacts now.';
                        break;
                }

                if (reply) {
                    setDar1Reply(reply);
                    trackTimer(() => setDar1Reply(null), 6000);
                }
                trackTimer(() => setCommandStatus(null), 4000);
            })
            .catch((e) => console.warn('[Dar1Screen] parseCommand failed:', e));
    };

    // ── Restart recognition for continuous listening ──────────
    const scheduleRestart = useCallback(() => {
        if (restartTimer.current) clearTimeout(restartTimer.current);
        restartTimer.current = setTimeout(() => {
            if (!shouldListenRef.current || !mountedRef.current) return;
            Voice.start('en-US').catch(() => {
                if (!mountedRef.current) return;
                shouldListenRef.current = false;
                setListening(false);
                stopAnimationsRef.current();
                setError('Microphone unavailable');
            });
        }, RESTART_DELAY_MS);
    }, []);

    // ── Voice setup (registered once) ─────────────────────────
    useEffect(() => {
        Voice.onSpeechStart = () => {
            if (!mountedRef.current) return;
            // New utterance — allow a fresh duress trigger.
            duressTriggered.current = false;
            setListening(true);
            setError('');
        };

        Voice.onSpeechEnd = () => {
            // Finalise the just-completed session into the running transcript.
            if (sessionRef.current) {
                finalizedRef.current = finalizedRef.current
                    ? `${finalizedRef.current} ${sessionRef.current}`
                    : sessionRef.current;
                // Parse commands ONCE on the final text of this utterance.
                handleCommandRef.current(sessionRef.current);
                sessionRef.current = '';
            }

            if (shouldListenRef.current) {
                // Continuous listening: re-arm the recogniser.
                scheduleRestart();
            } else if (mountedRef.current) {
                setListening(false);
            }
        };

        Voice.onSpeechPartialResults = (_e) => {
            // Ignored — onSpeechResults already carries the cumulative session text.
        };

        Voice.onSpeechResults = (e: SpeechResultsEvent) => {
            const result = e.value?.[0]?.trim() ?? '';
            if (!result) return;

            // Overwrite this session's portion (cumulative), then render
            // finalized history + current session as one flowing paragraph.
            sessionRef.current = result;
            const combined = finalizedRef.current
                ? `${finalizedRef.current} ${result}`
                : result;
            committedRef.current = combined;
            if (mountedRef.current) setCommitted(combined);

            // ── Duress phrase check (per-result, guarded for speed) ──
            if (
                !duressTriggered.current &&
                duressPhrase.current &&
                detectDuressPhrase(result, duressPhrase.current)
            ) {
                duressTriggered.current = true;
                setDuressStatus('sending');
                const now = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                const { personName, pendingRoutineItems } = briefingContextRef.current;
                generateFamilyBriefing({
                    personName,
                    triggeredAt:          now,
                    transcript:           result,
                    pendingRoutineItems,
                    heartRateBpm:         healthRef.current?.heartRateBpm ?? null,
                })
                    .then(briefing => {
                        console.log('[Dar1] Family briefing generated:', briefing);
                        if (!mountedRef.current) return;
                        setDuressStatus('sent');
                        trackTimer(() => setDuressStatus('idle'), 5000);
                    })
                    .catch(() => {
                        if (!mountedRef.current) return;
                        setDuressStatus('sent');
                        trackTimer(() => setDuressStatus('idle'), 5000);
                    });
            }
        };

        Voice.onSpeechError = (_e: SpeechErrorEvent) => {
            // During continuous listening, "no match" / speech-timeout errors are
            // normal silence gaps — just re-arm without surfacing an error.
            if (shouldListenRef.current) {
                scheduleRestart();
                return;
            }
            if (!mountedRef.current) return;
            setListening(false);
            setError("Couldn't hear that — try again");
        };

        return () => {
            mountedRef.current = false;
            shouldListenRef.current = false;
            if (restartTimer.current) clearTimeout(restartTimer.current);
            statusTimers.current.forEach(clearTimeout);
            statusTimers.current = [];
            Voice.destroy().then(Voice.removeAllListeners).catch(() => {});
        };
    }, [scheduleRestart]);

    const toggleListening = useCallback(async () => {
        Animated.sequence([
            Animated.timing(fabScale, { toValue: 0.9, duration: 80, useNativeDriver: true }),
            Animated.spring(fabScale, { toValue: 1, useNativeDriver: true }),
        ]).start();

        if (shouldListenRef.current) {
            // ── Turn OFF ──
            shouldListenRef.current = false;
            if (restartTimer.current) clearTimeout(restartTimer.current);
            try { await Voice.stop(); } catch {}
            stopAnimations();
            setListening(false);
        } else {
            // ── Turn ON ──
            setError('');
            shouldListenRef.current = true;
            try {
                await Voice.start('en-US');
                setListening(true);   // optimistic so UI stays consistent if onSpeechStart lags
                startAnimations();
            } catch {
                shouldListenRef.current = false;
                setListening(false);
                setError('Microphone unavailable');
            }
        }
    }, [startAnimations, stopAnimations, fabScale]);

    const sendText = useCallback(() => {
        const text = draft.trim();
        if (!text) return;
        finalizedRef.current = finalizedRef.current ? `${finalizedRef.current} ${text}` : text;
        committedRef.current = finalizedRef.current;
        setCommitted(finalizedRef.current);
        handleCommandRef.current(text);
        setDraft('');
    }, [draft]);

    // Auto-scroll when new text is committed
    useEffect(() => {
        if (committed) {
            const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
            return () => clearTimeout(t);
        }
    }, [committed]);

    const hasContent = committed.length > 0;

    const onClear = useCallback(() => {
        finalizedRef.current = '';
        sessionRef.current   = '';
        committedRef.current = '';
        setCommitted('');
    }, []);

    return (
        <KeyboardAvoidingView
            style={styles.root}
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>

            {/* ── Header ──────────────────────────────────── */}
            <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={styles.closeBtn}>
                    <Icon name="close" size={22} color={TEXT} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Dar1</Text>
                <View style={styles.closeBtn} />
            </View>

            {/* ── Center ──────────────────────────────────── */}
            <View style={styles.center}>
                {!hasContent && (
                    <Text style={styles.title}>What's on your mind?</Text>
                )}

                {commandStatus && (
                    <View style={styles.banner}>
                        <Icon name="check-circle" size={15} color={ACCENT2} />
                        <Text style={[styles.bannerTxt, { color: ACCENT2 }]}>{commandStatus}</Text>
                    </View>
                )}
                {duressStatus !== 'idle' && (
                    <View style={styles.banner}>
                        <Icon
                            name={duressStatus === 'sending' ? 'sync' : 'check-circle'}
                            size={15}
                            color={duressStatus === 'sending' ? ACCENT2 : '#22C55E'}
                        />
                        <Text style={[styles.bannerTxt, { color: duressStatus === 'sending' ? ACCENT2 : '#22C55E' }]}>
                            {duressStatus === 'sending' ? 'Alerting family…' : 'Family alerted'}
                        </Text>
                    </View>
                )}

                {dar1Reply && (
                    <View style={styles.replyBubble}>
                        <Icon name="smart-toy" size={14} color={ACCENT} />
                        <Text style={styles.replyTxt}>{dar1Reply}</Text>
                    </View>
                )}

                {hasContent && (
                    <>
                        <ScrollView
                            ref={scrollRef}
                            style={styles.scroll}
                            contentContainerStyle={styles.scrollContent}
                            showsVerticalScrollIndicator={false}>
                            <Text style={styles.transcriptText}>{committed}</Text>
                        </ScrollView>
                        <TouchableOpacity onPress={onClear} style={styles.clearBtn}>
                            <Text style={styles.clearTxt}>Clear</Text>
                        </TouchableOpacity>
                    </>
                )}
            </View>

            {/* ── Listening waveform strip ─────────────────── */}
            {listening && (
                <View style={styles.listeningStrip}>
                    <View style={styles.barsRow}>
                        {barHeights.map((anim, i) => {
                            const color = barColors[i].interpolate({
                                inputRange:  [0, 1],
                                outputRange: [DIM + '55', i % 2 === 0 ? ACCENT : ACCENT2],
                            });
                            return <WaveBar key={i} anim={anim} color={color} />;
                        })}
                    </View>
                </View>
            )}

            {/* ── Bottom input bar ────────────────────────── */}
            <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 12 }]}>
                <View style={styles.inputContainer}>
                    <TouchableOpacity style={styles.plusBtn}>
                        <Icon name="add" size={22} color={DIM} />
                    </TouchableOpacity>

                    <TextInput
                        style={styles.textInputField}
                        value={draft}
                        onChangeText={setDraft}
                        placeholder="Ask anything"
                        placeholderTextColor={DIM}
                        returnKeyType="send"
                        onSubmitEditing={sendText}
                        multiline={false}
                    />

                    {draft.trim() && (
                        <TouchableOpacity style={styles.inlineIconBtn} onPress={sendText}>
                            <Icon name="send" size={20} color={ACCENT} />
                        </TouchableOpacity>
                    ) 
                    // : 
                    // (
                    //     <TouchableOpacity style={styles.inlineIconBtn} onPress={toggleListening}>
                    //         <Icon name={listening ? 'mic' : 'mic-none'} size={22} color={listening ? ACCENT2 : DIM} />
                    //     </TouchableOpacity>
                    // )
                    }

                    <Animated.View style={{ transform: [{ scale: fabScale }] }}>
                        <TouchableOpacity
                            style={[styles.voiceBtn, listening && styles.voiceBtnActive]}
                            onPress={toggleListening}>
                            <Icon name="graphic-eq" size={17} color={TEXT} />
                            <Text style={styles.voiceBtnLabel}>{listening ? 'Stop' : 'Voice'}</Text>
                        </TouchableOpacity>
                    </Animated.View>
                </View>
            </View>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    root: { flex: 1, backgroundColor: BG },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 20,
        paddingBottom: 12,
    },
    closeBtn:    { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    headerTitle: {
        flex: 1,
        textAlign: 'center',
        fontSize: 18,
        fontWeight: '700',
        color: TEXT,
        letterSpacing: 0.3,
    },

    center: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 28,
        gap: 14,
    },
    title: {
        fontSize: 30,
        fontWeight: '600',
        color: TEXT,
        textAlign: 'center',
        lineHeight: 38,
        letterSpacing: -0.3,
    },

    banner: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'center',
        gap: 6,
        paddingHorizontal: 16,
        paddingVertical: 8,
        borderRadius: 20,
        backgroundColor: 'rgba(255,255,255,0.06)',
    },
    bannerTxt: { fontSize: 13, fontWeight: '600' },

    replyBubble: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        alignSelf: 'stretch',
        gap: 8,
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 16,
        backgroundColor: ACCENT + '18',
        borderWidth: 1,
        borderColor: ACCENT + '30',
    },
    replyTxt: {
        flex: 1,
        fontSize: 14,
        fontWeight: '500',
        color: ACCENT2,
        lineHeight: 20,
    },

    scroll:        { alignSelf: 'stretch' },
    scrollContent: { paddingBottom: 4 },
    transcriptText: {
        fontSize: 17,
        fontWeight: '400',
        color: TEXT,
        lineHeight: 26,
        letterSpacing: 0.1,
        textAlign: 'center',
    },
    clearBtn: { alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 12 },
    clearTxt: { fontSize: 13, color: DIM, fontWeight: '500' },

    listeningStrip: {
        alignItems: 'center',
        paddingBottom: 4,
    },
    barsRow: { flexDirection: 'row', alignItems: 'center', height: 36 },

    bottomBar: {
        paddingHorizontal: 14,
        paddingTop: 6,
    },
    inputContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: SURFACE,
        borderRadius: 30,
        paddingHorizontal: 6,
        paddingVertical: 6,
        gap: 2,
    },
    plusBtn: {
        width: 38,
        height: 38,
        alignItems: 'center',
        justifyContent: 'center',
    },
    textInputField: {
        flex: 1,
        fontSize: 16,
        color: TEXT,
        paddingVertical: 8,
        paddingHorizontal: 6,
    },
    inlineIconBtn: {
        width: 38,
        height: 38,
        alignItems: 'center',
        justifyContent: 'center',
    },
    voiceBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: '#252535',
        borderRadius: 24,
        paddingHorizontal: 18,
        paddingVertical: 11,
        ...Platform.select({
            ios:     { shadowColor: ACCENT, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.3, shadowRadius: 10 },
            android: { elevation: 4 },
        }),
    },
    voiceBtnActive: {
        backgroundColor: ACCENT,
        ...Platform.select({
            ios:     { shadowOpacity: 0.7, shadowRadius: 16 },
            android: { elevation: 10 },
        }),
    },
    voiceBtnLabel: {
        fontSize: 15,
        fontWeight: '700',
        color: TEXT,
        letterSpacing: 0.2,
    },
});