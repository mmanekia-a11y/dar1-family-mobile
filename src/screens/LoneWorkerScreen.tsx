import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    Vibration,
    ScrollView,
    PanResponder,
    Platform,
    PermissionsAndroid,
    Modal,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import Geolocation from '@react-native-community/geolocation';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getFallDetector, type FallDetectionEvent } from '../utils/FallDetection';
import { triggerSOS } from '../utils/sosApi';
import { EmergencyIntentEmitter } from '../modules/EmergencyIntentModule';
import { useWatchBridge } from '../utils/useWatchBridge';
import { getBackgroundListener } from '../utils/BackgroundListener';
import MapView, { PROVIDER_DEFAULT } from 'react-native-maps';
import Config from 'react-native-config';
import { useTheme } from '../contexts/ThemeContext';

// ── Types ──────────────────────────────────────────────

type LoneWorkerCategory = {
    id: string;
    title: string;
    subtitle: string;
    icon: string;
    type: 'workplace_violence' | 'medical' | 'other' | 'generic';
    color: string;
};

type RootStackParamList = {
    LoneWorker: undefined;
    ShiftMode: { sessionId: string | null; checkInInterval: number };
    Settings: undefined;
    EmergencyActive: { sessionId: string | null };
    Timeline: {
        category: string | null;
        incidentId: string;
        incidentNumber: string;
        initialTimeline: any[];
        triggerSource?: 'immediate' | 'slider';
    };
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'LoneWorker'>;
};

const RING_SIZE = 220;
const RING_RADIUS = RING_SIZE / 2;

// ── Component ──────────────────────────────────────────

export default function LoneWorkerScreen({ navigation }: Props) {
    const { authState } = useAuth();
    const userName = authState.responderProfile?.name || 'Worker';
    const { colors, mode } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    // ── State ─────────────────────────────────────────────
    const [status, setStatus] = useState<'OK' | 'CHECK_IN_DUE' | 'ALERT'>('OK');
    const [panicActive, setPanicActive] = useState(false);
    const [panicCountdown, setPanicCountdown] = useState(3);
    const [selectedCategory, setSelectedCategory] = useState<LoneWorkerCategory | null>(null);

    const [locationLabel, setLocationLabel] = useState<string>('Locating…');
    const [locationOverride, setLocationOverride] = useState<string | null>(null);
    const [showLocationPicker, setShowLocationPicker] = useState(false);
    const [pickerRegion, setPickerRegion] = useState<{ latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null>(null);

    // Fall detection state
    const [fallDetectionStatus, setFallDetectionStatus] = useState<string>('monitoring');
    const [fallCountdown, setFallCountdown] = useState(30);
    const [showFallAlert, setShowFallAlert] = useState(false);

    // Refs
    const sessionIdRef = useRef<string | null>(null);
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const outerRingAnim = useRef(new Animated.Value(1)).current;
    const panicTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const latestLocationRef = useRef<{ lat: number; lng: number; accuracy: number | undefined } | null>(null);
    const shiftStartRef = useRef(new Date());

    // ── SOS hold-to-trigger ───────────────────────────────
    const HOLD_DURATION = 1800;
    const sosHoldAnim = useRef(new Animated.Value(0)).current;
    const sosHoldRef = useRef<Animated.CompositeAnimation | null>(null);
    const sosHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const startSosHold = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        sosHoldAnim.setValue(0);
        sosHoldRef.current = Animated.timing(sosHoldAnim, {
            toValue: 1,
            duration: HOLD_DURATION,
            useNativeDriver: false,
        });
        sosHoldRef.current.start(({ finished }) => {
            if (finished) handleImmediatePanic();
        });
    }, [sosHoldAnim, status, panicActive]);

    const cancelSosHold = useCallback(() => {
        sosHoldRef.current?.stop();
        if (sosHoldTimerRef.current) clearTimeout(sosHoldTimerRef.current);
        Animated.timing(sosHoldAnim, {
            toValue: 0,
            duration: 200,
            useNativeDriver: false,
        }).start();
    }, [sosHoldAnim]);

    // ── Call 911 slider ───────────────────────────────────
    const SLIDER_WIDTH = 280;
    const THUMB_SIZE = 52;
    const MAX_DRAG = SLIDER_WIDTH - THUMB_SIZE - 8;
    const sliderX = useRef(new Animated.Value(0)).current;
    const sliderDragging = useRef(false);

    const sliderPanResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onMoveShouldSetPanResponder: () => true,
            onPanResponderGrant: () => { sliderDragging.current = true; },
            onPanResponderMove: (_, gs) => {
                const clamped = Math.max(0, Math.min(gs.dx, MAX_DRAG));
                sliderX.setValue(clamped);
            },
            onPanResponderRelease: (_, gs) => {
                sliderDragging.current = false;
                if (gs.dx >= MAX_DRAG * 0.85) {
                    handlePanic();
                }
                Animated.spring(sliderX, { toValue: 0, useNativeDriver: false, bounciness: 8 }).start();
            },
            onPanResponderTerminate: () => {
                sliderDragging.current = false;
                Animated.spring(sliderX, { toValue: 0, useNativeDriver: false, bounciness: 8 }).start();
            },
        })
    ).current;

    // Shockwave animations
    const wave1 = useRef(new Animated.Value(0)).current;
    const wave2 = useRef(new Animated.Value(0)).current;
    const wave3 = useRef(new Animated.Value(0)).current;
    const fallWave1 = useRef(new Animated.Value(0)).current;
    const fallWave2 = useRef(new Animated.Value(0)).current;



    // ── Navigation Focus Listener ────────────────────────
    useEffect(() => {
        const unsubscribe = navigation.addListener('focus', () => {
            // Reset emergency state when returning from EmergencyActiveScreen or Timeline.
            setStatus('OK');
        });
        return unsubscribe;
    }, [navigation]);

    // ── Permissions ──────────────────────────────────────
    useEffect(() => {
        void (async () => {
            if (Platform.OS === 'android') {
                try {
                    await PermissionsAndroid.requestMultiple([
                        PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
                        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
                    ]);
                } catch (err) {
                    console.warn(err);
                }
            } else {
                Geolocation.requestAuthorization();
            }
        })();
    }, []);

    // ── Location Tracking ────────────────────────────────
    useEffect(() => {
        const reverseGeocode = async (lat: number, lng: number) => {
            try {
                const GOOGLE_API_KEY = Config.GOOGLE_MAPS_API_KEY;
                const res = await fetch(
                    `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${GOOGLE_API_KEY}`
                );
                if (!res.ok) throw new Error('Google Maps Geocoding rate limited');
                const data = await res.json();

                if (data.status !== 'OK' || !data.results || data.results.length === 0) {
                    throw new Error(`Google Maps Geocoding failed: ${data.status}`);
                }

                const label = data.results[0].formatted_address.split(',').slice(0, 3).join(',').trim();
                setLocationLabel(label || 'Unknown location');
            } catch {
                // keep previous
            }
        };

        Geolocation.getCurrentPosition(
            (pos) => {
                const { latitude, longitude, accuracy } = pos.coords;
                latestLocationRef.current = { lat: latitude, lng: longitude, accuracy };
                reverseGeocode(latitude, longitude);
            },
            (err) => console.warn('[Location] Initial fix failed:', err.message),
            { enableHighAccuracy: true, timeout: 10000 }
        );

        const watchId = Geolocation.watchPosition(
            (position) => {
                const { latitude, longitude } = position.coords;
                latestLocationRef.current = { lat: latitude, lng: longitude, accuracy: position.coords.accuracy };
            },
            (error) => console.log('[Location] Error:', error.message),
            { enableHighAccuracy: true, distanceFilter: 10, interval: 5000, fastestInterval: 2000 }
        );
        return () => Geolocation.clearWatch(watchId);
    }, []);

    // ── Fall Detection ───────────────────────────────────
    useEffect(() => {
        const detector = getFallDetector();
        detector.start(
            (event: FallDetectionEvent) => handleConfirmedFall(event),
            (secondsRemaining: number) => setFallCountdown(secondsRemaining),
            (detStatus) => {
                setFallDetectionStatus(detStatus);
                if (detStatus === 'countdown') setShowFallAlert(true);
                else if (detStatus === 'cancelled' || detStatus === 'monitoring') setShowFallAlert(false);
            },
        );
        return () => detector.stop();
    }, []);

    // ── App Intents + Apple Watch ─────────────────────────
    useEffect(() => {
        if (!EmergencyIntentEmitter) return;
        const subscription = EmergencyIntentEmitter.addListener('onSOSTriggered', () => handlePanic());
        return () => subscription.remove();
    }, []);

    // ── Pulse Animation ───────────────────────────────────
    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.02, duration: 2400, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 2400, useNativeDriver: true }),
            ])
        );
        const outerPulse = Animated.loop(
            Animated.sequence([
                Animated.timing(outerRingAnim, { toValue: 1.04, duration: 3000, useNativeDriver: true }),
                Animated.timing(outerRingAnim, { toValue: 1, duration: 3000, useNativeDriver: true }),
            ])
        );
        pulse.start();
        outerPulse.start();
        return () => { pulse.stop(); outerPulse.stop(); };
    }, []);

    // ── Panic Shockwave Animations ────────────────────────
    useEffect(() => {
        if (!panicActive) { [wave1, wave2, wave3].forEach(a => a.setValue(0)); return; }
        const animations = [wave1, wave2, wave3].map((anim, i) =>
            Animated.loop(
                Animated.sequence([
                    Animated.delay(i * 600),
                    Animated.timing(anim, { toValue: 1, duration: 1800, useNativeDriver: true }),
                    Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: true }),
                ])
            )
        );
        animations.forEach(a => a.start());
        return () => animations.forEach(a => a.stop());
    }, [panicActive]);

    // ── Fall Shockwave Animations ─────────────────────────
    useEffect(() => {
        if (!showFallAlert) { [fallWave1, fallWave2].forEach(a => a.setValue(0)); return; }
        const animations = [fallWave1, fallWave2].map((anim, i) =>
            Animated.loop(
                Animated.sequence([
                    Animated.delay(i * 800),
                    Animated.timing(anim, { toValue: 1, duration: 2000, useNativeDriver: true }),
                    Animated.timing(anim, { toValue: 0, duration: 0, useNativeDriver: true }),
                ])
            )
        );
        animations.forEach(a => a.start());
        return () => animations.forEach(a => a.stop());
    }, [showFallAlert]);

    // ── Emergency Handlers ────────────────────────────────

    const handleConfirmedFall = useCallback((_event: FallDetectionEvent) => {
        if (status === 'ALERT') return;
        setShowFallAlert(false);
        setStatus('ALERT');
        Vibration.vibrate([0, 500, 200, 500]);
        const loc = latestLocationRef.current
            ? { lat: latestLocationRef.current.lat, lng: latestLocationRef.current.lng }
            : null;
        triggerSOS(sessionIdRef.current, loc).then(result => {
            if (!result) return;
            navigation.navigate('Timeline', {
                category: 'MEDICAL',
                incidentId: result.incident_id,
                incidentNumber: result.incident_number,
                initialTimeline: [],
                triggerSource: 'immediate',
            });
        });
    }, [navigation, status]);

    const handleImmediatePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        setStatus('ALERT');
        Vibration.vibrate([0, 500, 200, 500]);
        const loc = latestLocationRef.current
            ? { lat: latestLocationRef.current.lat, lng: latestLocationRef.current.lng }
            : null;
        triggerSOS(sessionIdRef.current, loc).then(result => {
            if (!result) return;
            navigation.navigate('Timeline', {
                category: null,
                incidentId: result.incident_id,
                incidentNumber: result.incident_number,
                initialTimeline: [],
                triggerSource: 'immediate',
            });
        });
    }, [navigation, status, panicActive]);

    const handlePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(true);
        setPanicCountdown(3);
        setSelectedCategory(null);
        sliderX.setValue(0);
        Vibration.vibrate([0, 200, 100, 200, 100, 200]);
        let count = 3;
        panicTimerRef.current = setInterval(() => {
            count -= 1;
            setPanicCountdown(count);
            if (count <= 0) {
                if (panicTimerRef.current) clearInterval(panicTimerRef.current);
                setPanicActive(false);
                // Mark ALERT here so the slider can't re-trigger while on the SOS screen.
                // The focus listener resets this when the user returns to LoneWorker.
                setStatus('ALERT');
                navigation.navigate('EmergencyActive', { sessionId: sessionIdRef.current });
            }
        }, 1000);
    }, [navigation, status, panicActive]);

    // Apple Watch — urgent help triggers panic, check-in dismisses fall alert
    useWatchBridge({
        onUrgentHelp: handlePanic,
        onWatchCheckIn: () => setShowFallAlert(false),
    });

    const cancelPanic = useCallback(() => {
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(false);
        setPanicCountdown(3);
        setSelectedCategory(null);
        sosHoldAnim.setValue(0);
        sliderX.setValue(0);
    }, [sosHoldAnim]);

    const cancelFallAlert = useCallback(() => {
        const detector = getFallDetector();
        detector.cancelCountdown();
        setShowFallAlert(false);
    }, []);

    const handleUnsafeToggle = useCallback(() => {
        Vibration.vibrate(100);
        navigation.navigate('ShiftMode', {
            sessionId: sessionIdRef.current,
            checkInInterval: 5 * 60,
        });
    }, [navigation]);

    const getStatusColor = () => {
        switch (status) {
            case 'OK': return '#10b981';
            case 'CHECK_IN_DUE': return '#f59e0b';
            case 'ALERT': return '#ef4444';
        }
    };

    // ── Fall Alert Overlay ─────────────────────────────────
    if (showFallAlert) {
        const fallColor = '#f97316';
        return (
            <View style={[styles.container, { backgroundColor: '#0e0500' }]}>
                <StatusBar barStyle="light-content" />
                <View style={styles.overlayContainer}>
                    {[fallWave1, fallWave2].map((anim, i) => (
                        <Animated.View
                            key={i}
                            pointerEvents="none"
                            style={[styles.shockwaveRing, {
                                borderColor: fallColor,
                                opacity: anim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.5, 0] }),
                                transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 2.8] }) }],
                            }]}
                        />
                    ))}
                    <Animated.View style={[styles.overlayCircle, { backgroundColor: fallColor, transform: [{ scale: pulseAnim }] }]}>
                        <Icon name="personal-injury" size={48} color="#fff" />
                        <Text style={styles.overlayCountdown}>{fallCountdown}</Text>
                    </Animated.View>
                    <Text style={[styles.overlayTitle, { color: fallColor }]}>FALL DETECTED</Text>
                    <Text style={styles.overlaySubtitle}>Are you OK?</Text>
                    <Text style={styles.overlayDescription}>
                        Emergency responders will be notified in {fallCountdown}s unless you cancel.
                    </Text>
                    <TouchableOpacity style={[styles.overlayActionBtn, { borderColor: '#10b98166' }]} onPress={cancelFallAlert}>
                        <Icon name="check-circle" size={24} color="#10b981" />
                        <Text style={[styles.overlayActionText, { color: '#10b981' }]}>I'M OK — CANCEL</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.overlayActionBtn, { borderColor: '#ef444466', marginTop: 12 }]}
                        onPress={() => { cancelFallAlert(); handlePanic(); }}
                    >
                        <Icon name="emergency" size={24} color="#ef4444" />
                        <Text style={[styles.overlayActionText, { color: '#ef4444' }]}>I NEED HELP</Text>
                    </TouchableOpacity>
                </View>
            </View>
        );
    }

    // ── Panic Countdown Overlay ────────────────────────────
    if (panicActive) {
        const isSpecific = selectedCategory !== null;
        const alertColor = isSpecific ? selectedCategory!.color : '#ef4444';
        const alertTitle = isSpecific ? selectedCategory!.title.toUpperCase() : 'EMERGENCY SOS';
        const alertSubtitle = isSpecific ? selectedCategory!.subtitle : 'Alerting monitoring center';

        return (
            <View style={[styles.container, { backgroundColor: '#080000' }]}>
                <StatusBar barStyle="light-content" />
                <View style={styles.overlayContainer}>
                    {[wave1, wave2, wave3].map((anim, i) => (
                        <Animated.View
                            key={i}
                            pointerEvents="none"
                            style={[styles.shockwaveRing, {
                                borderColor: alertColor,
                                opacity: anim.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0, 0.6, 0] }),
                                transform: [{ scale: anim.interpolate({ inputRange: [0, 1], outputRange: [1, 3] }) }],
                            }]}
                        />
                    ))}
                    <Animated.View style={[styles.overlayCircle, { backgroundColor: alertColor, transform: [{ scale: pulseAnim }] }]}>
                        <Text style={styles.overlayCountdown}>{panicCountdown}</Text>
                    </Animated.View>
                    <Text style={[styles.overlayTitle, { color: alertColor }]}>{alertTitle}</Text>
                    <Text style={styles.overlaySubtitle}>{alertSubtitle}</Text>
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

    // ── Main Screen ────────────────────────────────────────

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* ── Top Bar ── */}
            <View style={styles.topBar}>
                <View style={styles.topBarLeft}>
                    <Icon name="shield" size={18} color={colors.text} />
                    <Text style={styles.topBarLogo}>Shield</Text>
                </View>
                <TouchableOpacity onPress={() => navigation.navigate('Settings')} style={styles.avatarBtn}>
                    <Icon name="settings" size={22} color="#64748b" />
                </TouchableOpacity>
            </View>

            <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
            >
                {/* ── Emergency Active Banner ── */}
                {/* {activeIncidentId && (
                    <TouchableOpacity
                        style={styles.emergencyBanner}
                        onPress={() => navigateToChat(activeIncidentId, 'generic')}
                        activeOpacity={0.8}
                    >
                        <Icon name="warning" size={18} color="#fff" />
                        <Text style={styles.emergencyBannerTitle} numberOfLines={1}>
                            {latestMessage || 'EMERGENCY ACTIVE — TAP TO OPEN'}
                        </Text>
                        <Icon name="chevron-right" size={18} color="#ffffff80" />
                    </TouchableOpacity>
                )} */}

                {/* ── Identity + Status Row ── */}
                <View style={styles.identitySection}>
                    <View style={styles.identityTop}>
                        <View style={styles.identityNameBlock}>
                            <Text style={styles.identityName}>{userName}</Text>
                            <View style={styles.identityStatusRow}>
                                <View style={[styles.statusDot, { backgroundColor: getStatusColor() }]} />
                                <Text style={[styles.identityStatusText, { color: getStatusColor() }]}>
                                    {status === 'OK' ? 'PROTECTED' : status === 'CHECK_IN_DUE' ? 'CHECK IN NOW' : 'EMERGENCY'}
                                </Text>
                            </View>
                        </View>

                    </View>
                    <View style={styles.locationRow}>
                        <Icon name="location-on" size={13} color="#f59e0b" />
                        <Text style={styles.locationText} numberOfLines={1}>
                            {(locationOverride || locationLabel).toUpperCase()}
                        </Text>
                        <TouchableOpacity
                            style={styles.adjustLocationBtn}
                            onPress={() => {
                                const loc = latestLocationRef.current;
                                setPickerRegion(loc ? {
                                    latitude: loc.lat, longitude: loc.lng,
                                    latitudeDelta: 0.008, longitudeDelta: 0.008,
                                } : { latitude: 29.7604, longitude: -95.3698, latitudeDelta: 0.008, longitudeDelta: 0.008 });
                                setShowLocationPicker(true);
                            }}
                            activeOpacity={0.8}
                        >
                            <Icon name="my-location" size={13} color="#f59e0b" />
                            <Text style={styles.adjustLocationText}>Fix</Text>
                        </TouchableOpacity>
                    </View>
                </View>

                {/* ── Location Picker Modal ── */}
                <Modal visible={showLocationPicker} animationType="slide" onRequestClose={() => setShowLocationPicker(false)}>
                    <View style={styles.pickerContainer}>
                        <View style={styles.pickerHeader}>
                            <TouchableOpacity onPress={() => setShowLocationPicker(false)} style={styles.pickerHeaderBtn}>
                                <Icon name="close" size={24} color="#94a3b8" />
                            </TouchableOpacity>
                            <Text style={styles.pickerTitle}>Adjust Your Location</Text>
                            <View style={{ width: 40 }} />
                        </View>
                        <Text style={styles.pickerHint}>Drag the map to position the pin on your exact location</Text>
                        <View style={styles.pickerMapWrap}>
                            {pickerRegion && (
                                <MapView
                                    provider={PROVIDER_DEFAULT}
                                    style={{ flex: 1 }}
                                    userInterfaceStyle={mode === 'dark' ? 'dark' : 'light'}
                                    initialRegion={pickerRegion}
                                    onRegionChangeComplete={(region: any) => setPickerRegion(region)}
                                    showsUserLocation
                                />
                            )}
                            <View pointerEvents="none" style={styles.pickerPin}>
                                <Icon name="location-on" size={40} color="#ef4444" />
                                <View style={styles.pickerPinShadow} />
                            </View>
                        </View>
                        <View style={styles.pickerFooter}>
                            <TouchableOpacity
                                style={styles.pickerConfirmBtn}
                                activeOpacity={0.85}
                                onPress={async () => {
                                    if (!pickerRegion) return;
                                    try {
                                        const GOOGLE_API_KEY = Config.GOOGLE_MAPS_API_KEY;
                                        const res = await fetch(
                                            `https://maps.googleapis.com/maps/api/geocode/json?latlng=${pickerRegion.latitude},${pickerRegion.longitude}&key=${GOOGLE_API_KEY}`
                                        );
                                        if (!res.ok) throw new Error('Google Maps Geocoding rate limited');
                                        const data = await res.json();

                                        if (data.status !== 'OK' || !data.results || data.results.length === 0) {
                                            throw new Error(`Google Maps Geocoding failed: ${data.status}`);
                                        }

                                        const label = data.results[0].formatted_address.split(',').slice(0, 3).join(',').trim();
                                        setLocationOverride(label);
                                    } catch (e) {
                                        setLocationOverride('Custom location');
                                        console.log("Custom location set", e)
                                    }
                                    setShowLocationPicker(false);
                                }}
                            >
                                <Icon name="check" size={20} color="#fff" />
                                <Text style={styles.pickerConfirmText}>Confirm Location</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </Modal>

                {/* ── Monitoring Mode row ── */}
                <View style={styles.quickActionsRow}>
                    {/* Safe Mode Card */}
                    <TouchableOpacity style={styles.safeModeTile} onPress={handleUnsafeToggle} activeOpacity={0.85}>
                        <View style={styles.safeModeIconWrap}>
                            <Icon name="visibility" size={24} color="#79AE6F" />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.safeModeTitle}>Enter Safe Mode</Text>
                            <Text style={styles.safeModeSub}>Enable for high-risk tasks</Text>
                        </View>
                        <Icon name="chevron-right" size={24} color="#ffffff30" />
                    </TouchableOpacity>
                </View>

                {/* ── SOS Button ── */}
                <View style={styles.sosSection}>
                    <View style={styles.sosButtonContainer}>
                        <View style={styles.sosMaxRing} pointerEvents="none" />
                        <Animated.View style={[{
                            transform: [{ scale: sosHoldAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.15] }) }]
                        }, styles.sosGlowWrap]}>
                            <TouchableOpacity
                                style={styles.sosBigBtn}
                                onPressIn={startSosHold}
                                onPressOut={cancelSosHold}
                                activeOpacity={0.9}
                                delayLongPress={HOLD_DURATION}
                            >
                                <View style={styles.helpTextWrap}>
                                    <Text style={styles.sosBigText}>URGENT HELP</Text>
                                    <Text style={styles.sosBigHint}>Hold to activate</Text>
                                </View>
                            </TouchableOpacity>
                        </Animated.View>
                    </View>

                    {/* <View style={styles.helpHintRow}>
                        <Icon name="touch-app" size={12} color="#334155" />
                        <Text style={styles.helpHintText}>Hold 2 seconds to trigger</Text>
                    </View> */}
                </View>

                <View style={{ height: 20 }} />
            </ScrollView >

            {/* ── SOS Slider (fixed bottom) ── */}
            <View style={styles.sliderBar} >
                <View style={styles.sliderTrack}>
                    <Animated.Text style={[styles.sliderLabel, {
                        opacity: sliderX.interpolate({ inputRange: [0, MAX_DRAG * 0.5], outputRange: [1, 0] }),
                    }]}>
                        Slide for SOS
                    </Animated.Text>
                    <Icon name="emergency" size={20} color="#ef444460" style={styles.sliderEndIcon} />
                    <Animated.View
                        style={[styles.sliderThumb, { transform: [{ translateX: sliderX }] }]}
                        {...sliderPanResponder.panHandlers}
                    >
                        <Text style={{ color: '#fff', fontWeight: '700' }}>911</Text>
                    </Animated.View>
                </View>
            </View >
        </View >
    );
}

// ── Styles ─────────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.bg,
    },

    // Top bar
    topBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 58,
        paddingHorizontal: 20,
        paddingBottom: 12,
    },
    topBarLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    topBarLogo: {
        fontSize: 18,
        fontWeight: '700',
        color: colors.text,
    },
    avatarBtn: {
        padding: 2,
    },

    scrollContent: {
        flexGrow: 1,
        paddingBottom: 12,
    },

    // Emergency active banner
    emergencyBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#ef4444',
        marginHorizontal: 20,
        marginBottom: 12,
        padding: 12,
        borderRadius: 12,
        gap: 8,
    },
    emergencyBannerTitle: {
        flex: 1,
        color: '#fff',
        fontWeight: '700',
        fontSize: 13,
    },

    // Identity section — compact
    identitySection: {
        paddingHorizontal: 20,
        marginBottom: 16,
        marginTop: 4,
    },
    identityTop: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
    },
    identityNameBlock: {
        flex: 1,
        gap: 4,
    },
    identityName: {
        fontSize: 22,
        fontWeight: '700',
        color: colors.text,
    },
    identityStatusRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    statusDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
    },
    identityStatusText: {
        fontSize: 11,
        fontWeight: '700',
        letterSpacing: 0.8,
    },
    locationRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        marginTop: 6,
    },
    locationText: {
        fontSize: 11,
        color: '#f59e0b',
        fontWeight: '600',
        letterSpacing: 0.5,
        flex: 1,
    },
    adjustLocationBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: '#f59e0b18',
        borderWidth: 1,
        borderColor: '#f59e0b40',
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    adjustLocationText: {
        fontSize: 11,
        color: '#f59e0b',
        fontWeight: '600',
    },

    // Quick actions: Safe Mode tile + 2x2 emergency grid
    quickActionsRow: {
        flexDirection: 'row',
        marginHorizontal: 20,
        marginBottom: 20,
        gap: 10,
    },

    safeModeTile: {
        flex: 1,
        backgroundColor: colors.bgCard,
        borderWidth: 1,
        borderColor: '#79AE6F30',
        borderRadius: 16,
        padding: 18,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
    },
    safeModeIconWrap: {
        width: 48,
        height: 48,
        borderRadius: 12,
        backgroundColor: '#79AE6F18',
        alignItems: 'center',
        justifyContent: 'center',
    },
    safeModeTitle: {
        fontSize: 16,
        fontWeight: '800',
        color: '#79AE6F',
        letterSpacing: 0.3,
    },
    safeModeSub: {
        fontSize: 12,
        color: colors.textSecondary,
        marginTop: 3,
    },

    sosSection: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 20,
    },

    // Fixed-size container that rings and button both live in — ensures ring is always centered on button
    sosButtonContainer: {
        width: RING_SIZE * 1.2,
        height: RING_SIZE * 1.2,
        alignItems: 'center',
        justifyContent: 'center',
    },

    sosMaxRing: {
        position: 'absolute',
        width: RING_SIZE * 1.2,
        height: RING_SIZE * 1.2,
        borderRadius: (RING_SIZE * 1.2) / 2,
        borderWidth: 5,
        borderColor: '#fb923c30',
    },

    sosGlowWrap: {
        width: RING_SIZE,
        height: RING_SIZE,
        borderRadius: RING_RADIUS,
        shadowColor: '#f97316',
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.3,
        shadowRadius: 30,
        elevation: 20,
    },

    sosBigBtn: {
        width: RING_SIZE,
        height: RING_SIZE,
        borderRadius: RING_RADIUS,
        backgroundColor: '#f97316',
        alignItems: 'center',
        justifyContent: 'center',

        // depth
        borderWidth: 3,
        borderColor: '#ffffff30',

        // subtle inner feel
        overflow: 'hidden',
    },

    // optional inner ring for premium feel
    sosInnerRing: {
        position: 'absolute',
        width: '85%',
        height: '85%',
        borderRadius: RING_RADIUS,
        borderWidth: 2,
        borderColor: '#ffffff20',
    },

    helpTextWrap: {
        alignItems: 'center',
    },

    sosBigText: {
        fontSize: 28,
        fontWeight: '800',
        color: '#FFFFFF',
        letterSpacing: 3,
        textAlign: 'center',
    },

    sosBigHint: {
        fontSize: 10,
        fontWeight: '600',
        color: '#ffffffcc',
        letterSpacing: 0.5,
        marginTop: 7,
        textTransform: 'uppercase',
    },

    helpHintRow: {
        position: "absolute",
        bottom: 26,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },

    helpHintText: {
        fontSize: 12,
        color: '#64748b',
        fontWeight: '500',
    },

    // Location picker modal
    pickerContainer: { flex: 1, backgroundColor: colors.bg },
    pickerHeader: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingTop: 58, paddingHorizontal: 20, paddingBottom: 12,
        borderBottomWidth: 1, borderBottomColor: colors.bgCard,
    },
    pickerHeaderBtn: { padding: 4, width: 40 },
    pickerTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
    pickerHint: { fontSize: 12, color: colors.textMuted, textAlign: 'center', paddingHorizontal: 20, paddingVertical: 12 },
    pickerMapWrap: { flex: 1, position: 'relative' },
    pickerPin: { position: 'absolute', top: '50%', left: '50%', marginLeft: -20, marginTop: -40, alignItems: 'center', zIndex: 10 },
    pickerPinShadow: { width: 10, height: 4, borderRadius: 5, backgroundColor: '#00000055', marginTop: -4 },
    pickerFooter: { padding: 20, borderTopWidth: 1, borderTopColor: colors.bgCard },
    pickerConfirmBtn: {
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        gap: 10, backgroundColor: '#10b981', borderRadius: 16, paddingVertical: 16,
    },
    pickerConfirmText: { fontSize: 16, fontWeight: '700', color: '#fff' },

    // Overlay (panic / fall)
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
    overlayActionBtn: {
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingVertical: 18, paddingHorizontal: 40, borderRadius: 14, borderWidth: 2,
    },
    overlayActionText: { fontSize: 15, fontWeight: '800', letterSpacing: 1 },
    cancelPanicBtn: { paddingVertical: 18, paddingHorizontal: 60, borderRadius: 14, borderWidth: 2, borderColor: '#ffffff33' },
    cancelPanicText: { fontSize: 16, fontWeight: '800', color: '#fff', letterSpacing: 2 },

    // Call 911 slider
    sliderBar: {
        paddingHorizontal: 20,
        paddingBottom: 36,
        paddingTop: 14,
        backgroundColor: colors.bg,
        alignItems: 'center',
    },
    sliderTrack: {
        width: 280,
        height: 60,
        borderRadius: 30,
        backgroundColor: colors.bgCard,
        borderWidth: 1,
        borderColor: '#ef444430',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    sliderLabel: {
        position: 'absolute', width: '100%', textAlign: 'center',
        fontSize: 14, fontWeight: '600', color: '#ef444480', letterSpacing: 0.5,
    },
    sliderEndIcon: { position: 'absolute', right: 18 },
    sliderThumb: {
        position: 'absolute', left: 4, width: 52, height: 52, borderRadius: 26,
        backgroundColor: '#ef4444', alignItems: 'center', justifyContent: 'center',
        shadowColor: '#ef4444', shadowOffset: { width: 0, height: 0 },
        shadowOpacity: 0.7, shadowRadius: 10, elevation: 8,
    },
});
}