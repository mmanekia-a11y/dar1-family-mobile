import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
    Animated,
    ScrollView,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    StatusBar,
    Vibration,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { StackActions } from '@react-navigation/native';
import { workerCloseIncident } from '../utils/incidentApi';
import { clearActiveIncidentScreen } from '../utils/storage';
import { call911 } from '../utils/emergencyCall';
import { Call } from '@twilio/voice-react-native-sdk';
import { triggerSOS } from '../utils/sosApi';
import {
    postTelemetry,
    endMonitoringSession,
    getActiveSessionId,
} from '../utils/monitoringService';
import Geolocation from '@react-native-community/geolocation';
import Config from 'react-native-config';
import { useTheme } from '../contexts/ThemeContext';

type Props = NativeStackScreenProps<RootStackParamList, 'EmergencyActive'>;

type CallMethod = 'twilio' | 'native_dialer' | 'offline' | null;

// ── Sub-component ─────────────────────────────────────────

function StatusRow({
    icon,
    label,
    active,
    loading = false,
    colors,
}: {
    icon: string;
    label: string;
    active: boolean;
    loading?: boolean;
    colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors'];
}) {
    const dotOpacity = useRef(new Animated.Value(1)).current;

    useEffect(() => {
        if (!loading) return;
        const blink = Animated.loop(
            Animated.sequence([
                Animated.timing(dotOpacity, { toValue: 0.2, duration: 500, useNativeDriver: true }),
                Animated.timing(dotOpacity, { toValue: 1, duration: 500, useNativeDriver: true }),
            ])
        );
        blink.start();
        return () => blink.stop();
    }, [loading, dotOpacity]);

    return (
        <View style={srStyles.statusRow}>
            <Animated.View style={{ opacity: loading ? dotOpacity : 1 }}>
                <Icon
                    name={active ? 'check-circle' : 'radio-button-unchecked'}
                    size={18}
                    color={active ? colors.accentGreen : colors.borderStrong}
                />
            </Animated.View>
            <Text style={[srStyles.statusLabel, { color: active ? colors.text : colors.textMuted }]}>{label}</Text>
        </View>
    );
}

const srStyles = StyleSheet.create({
    statusRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
    },
    statusLabel: {
        fontSize: 15,
        fontWeight: '600',
    },
    statusLabelActive: {
        fontWeight: '600',
    },
});

// ── Main Screen ───────────────────────────────────────────

export default function EmergencyActiveScreen({ route, navigation }: Props) {
    const { sessionId, fromScreen, locationOverride } = route.params;
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [callMethod, setCallMethod] = useState<CallMethod>(null);
    const [callSid, setCallSid] = useState<string | null>(null);
    const [commanderNotified, setCommanderNotified] = useState(false);
    const [locationShared, setLocationShared] = useState(false);
    const [incidentId, setIncidentId] = useState<string | null>(null);
    const [incidentNumber, setIncidentNumber] = useState<string | null>(null);
    const [locationLabel, setLocationLabel] = useState<string | null>(locationOverride ?? null);

    const incidentIdRef = useRef<string | null>(null);
    const activeCallRef = useRef<Call | null>(null);

    // ── Animations ────────────────────────────────────────
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const wave1 = useRef(new Animated.Value(0)).current;
    const wave2 = useRef(new Animated.Value(0)).current;
    const wave3 = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.06, duration: 900, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
            ])
        );
        const waves = [wave1, wave2, wave3].map((anim, i) =>
            Animated.loop(
                Animated.sequence([
                    Animated.delay(i * 600),
                    Animated.timing(anim, { toValue: 1, duration: 1800, useNativeDriver: true }),
                    Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: true }),
                ])
            )
        );
        pulse.start();
        waves.forEach(a => a.start());
        return () => {
            pulse.stop();
            waves.forEach(a => a.stop());
        };
    }, [pulseAnim, wave1, wave2, wave3]);

    // ── Location ──────────────────────────────────────────
    useEffect(() => {
        if (locationOverride) return; // already have the label from LoneWorker
        Geolocation.getCurrentPosition(
            async (pos) => {
                const { latitude, longitude } = pos.coords;
                try {
                    const res = await fetch(
                        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${latitude},${longitude}&key=${Config.GOOGLE_MAPS_API_KEY}`
                    );
                    const data = await res.json();
                    if (data.status === 'OK' && data.results?.[0]) {
                        const label = data.results[0].formatted_address
                            .split(',').slice(0, 2).join(',').trim();
                        if (label) setLocationLabel(label);
                    }
                } catch { /* silently ignore */ }
            },
            () => { },
            { enableHighAccuracy: true, timeout: 8000 },
        );
    }, []);

    // ── Emergency Initialization ──────────────────────────
    useEffect(() => {
        let mounted = true;
        Vibration.vibrate([0, 500, 200, 500]);

        const run = async () => {
            const sid = sessionId ?? (await getActiveSessionId());

            // 1. Place the call via backend → Twilio (falls back to native dialer if needed).
            //    Twilio handles call recording server-side.
            const callResult = await call911(sid);
            if (!mounted) return;

            setCallMethod(callResult.method);
            if (callResult.callSid) setCallSid(callResult.callSid);
            if (callResult.call) {
                activeCallRef.current = callResult.call;
                callResult.call.on(Call.Event.Disconnected, () => {
                    if (!mounted) return;
                    console.log('Call disconnected');
                    navigation.goBack();
                });
            }

            // If the backend already notified the commander (common when Twilio is used),
            // mark that immediately.
            if (callResult.commanderNotified) setCommanderNotified(true);
            if (callResult.incidentId) {
                incidentIdRef.current = callResult.incidentId;
                setIncidentId(callResult.incidentId);
                setIncidentNumber(callResult.incidentNumber ?? callResult.incidentId);
            }

            // 2. Share location
            Geolocation.getCurrentPosition(
                () => { if (mounted) setLocationShared(true); },
                () => { },
                { timeout: 5000, enableHighAccuracy: false },
            );

            // 3. If the backend didn't create an incident yet, create one now.
            if (!incidentIdRef.current && mounted) {
                let escalated = false;
                if (sid) {
                    try {
                        const res = await postTelemetry(sid, 'custom', { event: 'panic_button' });
                        if (res?.escalated && mounted) {
                            escalated = true;
                            const id = res.incident_id ?? 'UNKNOWN';
                            const num = res.incident_number ?? id;
                            incidentIdRef.current = id;
                            setIncidentId(id);
                            setIncidentNumber(num);
                            setCommanderNotified(true);
                        }
                    } catch (e) {
                        console.warn('[EmergencyActive] postTelemetry failed:', e);
                    }
                    endMonitoringSession(sid, 'panic').catch(() => { });
                }

                if (!escalated && mounted) {
                    let loc: { lat: number; lng: number } | undefined;
                    await new Promise<void>(resolve => {
                        Geolocation.getCurrentPosition(
                            pos => { loc = { lat: pos.coords.latitude, lng: pos.coords.longitude }; resolve(); },
                            () => resolve(),
                            { timeout: 3000, enableHighAccuracy: false },
                        );
                    });

                    triggerSOS(sid, loc ?? null)
                        .then(result => {
                            if (!mounted || !result) return;
                            incidentIdRef.current = result.incident_id;
                            setIncidentId(result.incident_id);
                            setIncidentNumber(result.incident_number);
                            setCommanderNotified(true);
                        })
                        .catch((e: unknown) => console.error('[EmergencyActive] triggerSOS failed:', e));
                }
            }
        };

        run();
        return () => { mounted = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Derived labels ────────────────────────────────────

    const callLabel = () => {
        if (callMethod === 'twilio') return callSid ? 'Call connected via Twilio' : 'Connecting via Twilio…';
        if (callMethod === 'native_dialer') return 'Call opened in phone dialer';
        if (callMethod === 'offline') return 'Call initiated (offline mode)';
        return 'Placing call…';
    };

    // ── Handlers ──────────────────────────────────────────
    const handleOpenChat = useCallback(() => {
        if (!incidentId || !incidentNumber) return;
        navigation.navigate('Timeline', {
            category: 'SECURITY',
            incidentId,
            incidentNumber,
            initialTimeline: [],
        });
    }, [incidentId, incidentNumber, navigation]);

    const handleEndCall = useCallback(async () => {
        activeCallRef.current?.disconnect();

        if (incidentIdRef.current) {
            await workerCloseIncident(incidentIdRef.current).catch(() => { });
            clearActiveIncidentScreen();
        }

        if (!activeCallRef.current) {
            // No SDK call object (backend-placed call) — navigate immediately.
            if (fromScreen === 'ShiftMode') {
                navigation.dispatch(StackActions.pop(2));
            } else {
                navigation.goBack();
            }
        }
        // If SDK call is active, the Disconnected event fires and navigates.
    }, [fromScreen, navigation]);

    // ── Render ────────────────────────────────────────────
    const callActive = callMethod !== null;

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} backgroundColor={colors.bg} />

            <View style={styles.header}>
                <View style={styles.headerRow1}>
                    <TouchableOpacity onPress={handleEndCall} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                        <Icon name="arrow-back-ios" size={20} color={colors.textMuted} style={{ marginLeft: 4 }} />
                    </TouchableOpacity>
                    <View style={styles.headerRow1Center}>
                        <Text style={styles.statusLiveLabel}>Emergency Status</Text>
                        <View style={styles.statusDotRow}>
                            <View style={styles.statusLiveDot} />
                            <Text style={styles.statusLiveValue}>
                                {callActive ? 'ACTIVE' : 'CONNECTING TO 911'}
                            </Text>
                        </View>
                    </View>
                    <View style={{ width: 24 }} />
                </View>

                {incidentNumber ? (
                    <Text style={styles.incidentIdLabel}>INCIDENT #{incidentNumber}</Text>
                ) : null}

                {locationLabel ? (
                    <View style={styles.locationRow}>
                        <Icon name="location-on" size={12} color="#f59e0b" />
                        <Text style={styles.locationLabel} numberOfLines={1}>{locationLabel}</Text>
                    </View>
                ) : null}

                {/* <View style={styles.headerRow3}>
                    <View style={[styles.sensorPill, callMethod === 'twilio' && styles.sensorPillActive]}>
                        <Icon 
                            name="phone-in-talk" 
                            size={12} 
                            color={callMethod === 'twilio' ? '#059669' : '#64748b'} 
                        />
                        <Text style={[styles.sensorPillText, callMethod === 'twilio' && { color: '#10b981' }]}>
                            AUDIO
                        </Text>
                    </View>
                    <View style={[styles.sensorPill, locationShared && styles.sensorPillActive]}>
                        <Icon 
                            name="location-on" 
                            size={12} 
                            color={locationShared ? '#059669' : '#64748b'} 
                        />
                        <Text style={[styles.sensorPillText, locationShared && { color: '#10b981' }]}>
                            GPS
                        </Text>
                    </View>
                </View> */}
            </View>

            <ScrollView
                style={styles.body}
                contentContainerStyle={styles.bodyContent}
                showsVerticalScrollIndicator={false}
            >
                <View style={styles.sosWrapper}>
                    {[wave1, wave2, wave3].map((anim, i) => (
                        <Animated.View
                            key={i}
                            pointerEvents="none"
                            style={[
                                styles.shockwaveRing,
                                {
                                    opacity: anim.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 0.4, 0.2, 0] }),
                                    transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 3.5] }) }],
                                },
                            ]}
                        />
                    ))}
                    <Animated.View style={[styles.sosCircle, { transform: [{ scale: pulseAnim }] }]}>
                        <Text style={{ color: '#fff', fontSize: 22, fontWeight: '900', letterSpacing: 1 }}>911</Text>
                    </Animated.View>
                    {/* <Text style={[styles.sosLabel, { position: 'absolute', bottom: -10 }]}>Call to 911 </Text> */}
                </View>

                <Text style={styles.subtitle}>
                    {callActive ? 'Monitoring & Assistance Active' : 'Establishing Secure Link…'}
                </Text>

                {callMethod === 'twilio' && (
                    <View style={styles.twilioBadge}>
                        <Icon name="record-voice-over" size={14} color="#f87171" style={{ marginRight: 8 }} />
                        <Text style={styles.twilioBadgeText}>Call & Ambient Encrypted</Text>
                    </View>
                )}

                <View style={styles.statusPanel}>
                    <Text style={styles.statusPanelTitle}>Global Response Status</Text>

                    <StatusRow
                        icon="call"
                        label={callLabel()}
                        active={callActive}
                        loading={!callActive}
                        colors={colors}
                    />

                    <View style={styles.statusDivider} />

                    <StatusRow
                        icon="admin-panel-settings"
                        label={commanderNotified ? 'Commander oversight active' : 'Initiating commander link…'}
                        active={commanderNotified}
                        loading={!commanderNotified && callActive}
                        colors={colors}
                    />

                    <View style={styles.statusDivider} />

                    <StatusRow
                        icon="my-location"
                        label="Precision location tracking"
                        active={locationShared}
                        loading={!locationShared && callActive}
                        colors={colors}
                    />
                </View>

                {callSid ? (
                    <Text style={styles.callSidLabel}>SESSION REF: {callSid.slice(0, 12).toUpperCase()}</Text>
                ) : null}
            </ScrollView>

            <View style={styles.footer}>
                <TouchableOpacity
                    style={[styles.chatBtn, !incidentId && styles.chatBtnPending]}
                    onPress={handleOpenChat}
                    disabled={!incidentId}
                    activeOpacity={0.8}
                >
                    <Icon name="forum" size={22} color="#fff" />
                    <Text style={styles.chatBtnText}>
                        {incidentId ? 'Open Incident Command' : 'Awaiting Incident Link…'}
                    </Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.endCallBtn}
                    onPress={handleEndCall}
                    activeOpacity={0.7}
                >
                    <Icon name="call-end" size={20} color="#fff" />
                    <Text style={styles.endCallBtnText}>Resolve & Close Call</Text>
                </TouchableOpacity>
            </View>
        </View>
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
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            paddingTop: 60,
            paddingHorizontal: 20,
            paddingBottom: 24,
            backgroundColor: 'transparent',
            zIndex: 10,
        },
        headerRow1: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 16,
        },
        headerRow1Center: {
            position: 'absolute',
            top: 4,
            left: 0,
            right: 0,
            alignItems: 'center',
        },
        statusLiveLabel: {
            fontSize: 10,
            fontWeight: '800',
            color: colors.textSecondary,
            letterSpacing: 2,
            marginBottom: 4,
            textTransform: 'uppercase',
        },
        statusDotRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
        },
        statusLiveDot: {
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: '#ef4444',
            shadowColor: '#ef4444',
            shadowOpacity: 0.8,
            shadowRadius: 5,
        },
        statusLiveValue: {
            fontSize: 18,
            fontWeight: '900',
            color: colors.text,
        },
        incidentIdLabel: {
            fontSize: 11,
            color: colors.textMuted,
            fontFamily: 'System',
            fontWeight: '600',
            letterSpacing: 2,
            marginTop: 10,
            textAlign: 'center',
        },
        locationRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            marginTop: 12,
        },
        locationLabel: {
            fontSize: 11,
            color: '#f59e0b',
            fontWeight: '600',
            letterSpacing: 0.4,
        },
        headerRow3: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
        },
        sensorPill: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            backgroundColor: colors.bgCard,
            borderWidth: 1,
            borderColor: colors.borderStrong,
            borderRadius: 12,
            paddingHorizontal: 12,
            paddingVertical: 6,
        },
        sensorPillActive: {
            borderColor: colors.accentGreen,
            backgroundColor: `${colors.accentGreen}1A`,
        },
        sensorPillText: {
            fontSize: 11,
            fontWeight: '800',
            color: colors.textMuted,
            letterSpacing: 1,
        },
        sensorDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: colors.borderStrong,
        },

        // ── Body ──────────────────────────────────────────────
        body: {
            flex: 1,
        },
        bodyContent: {
            alignItems: 'center',
            paddingHorizontal: 24,
            paddingTop: 160,
            paddingBottom: 40,
        },

        // ── SOS ───────────────────────────────────────────────
        sosWrapper: {
            alignItems: 'center',
            justifyContent: 'center',
            width: 200,
            height: 200,
            marginBottom: 32,
        },
        shockwaveRing: {
            position: 'absolute',
            width: 140,
            height: 140,
            borderRadius: 70,
            borderWidth: 1.5,
            borderColor: '#ef4444',
        },
        sosCircle: {
            width: 110,
            height: 110,
            borderRadius: 55,
            backgroundColor: '#ef4444',
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#ef4444',
            shadowOpacity: 0.6,
            shadowRadius: 25,
            shadowOffset: { width: 0, height: 0 },
            elevation: 20,
        },
        sosLabel: {
            color: '#fff',
            fontWeight: '900',
            fontSize: 16,
            letterSpacing: 4,
            marginTop: 4,
        },
        subtitle: {
            color: colors.textSecondary,
            fontSize: 16,
            fontWeight: '600',
            textAlign: 'center',
            marginBottom: 24,
        },

        // ── Twilio badge ──────────────────────────────────────
        twilioBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: '#ef444415',
            borderWidth: 1,
            borderColor: '#ef444430',
            borderRadius: 24,
            paddingHorizontal: 16,
            paddingVertical: 8,
            marginBottom: 32,
        },
        twilioBadgeText: {
            color: '#f87171',
            fontSize: 12,
            fontWeight: '800',
            letterSpacing: 1.5,
            textTransform: 'uppercase',
        },

        // ── Status panel ──────────────────────────────────────
        statusPanel: {
            width: '100%',
            backgroundColor: colors.bgCard + '40',
            borderRadius: 24,
            borderWidth: 1,
            borderColor: colors.border + '80',
            padding: 24,
            marginBottom: 24,
            shadowColor: '#000',
            shadowOpacity: 0.2,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
        },
        statusPanelTitle: {
            fontSize: 11,
            fontWeight: '800',
            color: colors.textSecondary,
            letterSpacing: 2,
            marginBottom: 20,
            textTransform: 'uppercase',
        },
        statusDivider: {
            height: 1,
            backgroundColor: colors.borderSubtle,
            marginVertical: 16,
        },
        statusRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
        },
        statusLabel: {
            color: colors.textMuted,
            fontSize: 15,
            fontWeight: '600',
        },
        statusLabelActive: {
            color: colors.text,
        },

        // ── Call SID ──────────────────────────────────────────
        callSidLabel: {
            color: colors.textMuted,
            fontSize: 12,
            fontFamily: 'monospace',
            alignSelf: 'center',
            marginTop: 8,
        },

        // ── Footer ────────────────────────────────────────────
        footer: {
            paddingHorizontal: 24,
            paddingBottom: 48,
            paddingTop: 20,
            backgroundColor: colors.bg,
            gap: 12,
        },
        chatBtn: {
            backgroundColor: colors.accent,
            borderRadius: 16,
            height: 60,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            shadowColor: colors.accent,
            shadowOpacity: 0.4,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
        },
        chatBtnPending: {
            backgroundColor: colors.bgCard,
            shadowOpacity: 0,
        },
        chatBtnText: {
            color: '#fff',
            fontWeight: '800',
            fontSize: 17,
        },
        endCallBtn: {
            backgroundColor: '#065f46',
            borderRadius: 16,
            height: 56,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
        },
        endCallBtnText: {
            color: '#fff',
            fontWeight: '700',
            fontSize: 16,
        },
        cancelBtn: {
            height: 50,
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: 8,
        },
        cancelBtnText: {
            color: colors.textSecondary,
            fontSize: 14,
            fontWeight: '700',
            textTransform: 'uppercase',
            letterSpacing: 1,
        },
    });
}
