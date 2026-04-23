import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    Vibration,
    Platform,
    PermissionsAndroid,
    Modal,
    Dimensions,
    Image,
} from 'react-native';
import { api } from '../utils/apiClient';
import { useAuth } from '../contexts/AuthContext';
import Geolocation from '@react-native-community/geolocation';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getFallDetector, type FallDetectionEvent } from '../utils/FallDetection';
import { triggerSOS } from '../utils/sosApi';
import { call911 } from '../utils/emergencyCall';
import { EmergencyIntentEmitter } from '../modules/EmergencyIntentModule';
import { useWatchBridge } from '../utils/useWatchBridge';
import MapView, { Marker, Circle, PROVIDER_DEFAULT, PROVIDER_GOOGLE } from 'react-native-maps';
import Config from 'react-native-config';
import { useTheme } from '../contexts/ThemeContext';
import HoldButton from '../components/HoldButton';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const SLIDER_WIDTH = Math.floor((SCREEN_WIDTH - 40 - 8) / 2);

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
    ShiftMode: { sessionId: string | null; checkInInterval: number; locationOverride?: string; locationOverrideCoords?: { lat: number; lng: number } };
    Settings: undefined;
    EmergencyActive: { sessionId: string | null; locationOverride?: string };
    Timeline: {
        category: string | null;
        incidentId: string;
        incidentNumber: string;
        initialTimeline: any[];
        triggerSource?: 'immediate' | 'slider';
        locationOverride?: string;
    };
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'LoneWorker'>;
};



// ── Component ──────────────────────────────────────────

export default function LoneWorkerScreen({ navigation }: Props) {
    const { authState } = useAuth();
    const userName = authState.responderProfile?.name || 'Worker';
    const { colors, mode } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    // ── Avatar ────────────────────────────────────────────
    const [avatarUri, setAvatarUri] = useState<string | null>(null);
    const [avatarError, setAvatarError] = useState(false);

    useEffect(() => {
        api.get<any>('/users/me').then(res => {
            const data = (res as any)?.data ?? res;
            const raw = data?.profile_picture || data?.profile_picture_url || data?.avatar_url || data?.photo_url || null;
            if (!raw) return;
            if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
                setAvatarUri(raw);
            } else {
                const mime = raw.startsWith('/9j/') ? 'image/jpeg' : 'image/png';
                setAvatarUri(`data:${mime};base64,${raw}`);
            }
        }).catch(() => {});
    }, []);

    // ── State ─────────────────────────────────────────────
    const [status, setStatus] = useState<'OK' | 'CHECK_IN_DUE' | 'ALERT'>('OK');
    const [panicActive, setPanicActive] = useState(false);
    const [panicCountdown, setPanicCountdown] = useState(3);
    const [selectedCategory, setSelectedCategory] = useState<LoneWorkerCategory | null>(null);

    const [locationLabel, setLocationLabel] = useState<string>('Locating…');
    const [locationOverride, setLocationOverride] = useState<string | null>(null);
    const locationOverrideRef = useRef<boolean>(false);
    const locationOverrideLabelRef = useRef<string | null>(null);
    const overrideCoordRef = useRef<{ lat: number; lng: number } | null>(null);
    const geocodeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [showLocationPicker, setShowLocationPicker] = useState(false);
    const [pickerRegion, setPickerRegion] = useState<{ latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number } | null>(null);

    // Live map location state
    const [mapLocation, setMapLocation] = useState<{ latitude: number; longitude: number } | null>(null);
    const mapRef = useRef<MapView>(null);

    // Custom Marker Expansion State
    const [markerExpanded, setMarkerExpanded] = useState(false);
    const markerExpandAnim = useRef(new Animated.Value(0)).current;

    const toggleMarkerExpand = useCallback(() => {
        const toValue = markerExpanded ? 0 : 1;
        Animated.spring(markerExpandAnim, {
            toValue,
            stiffness: 260,
            damping: 20,
            useNativeDriver: true,
        }).start();
        setMarkerExpanded(!markerExpanded);
    }, [markerExpanded, markerExpandAnim]);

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
                setMapLocation({ latitude, longitude });
                reverseGeocode(latitude, longitude);
            },
            (err) => console.warn('[Location] Initial fix failed:', err.message),
            { enableHighAccuracy: true, timeout: 10000 }
        );

        const watchId = Geolocation.watchPosition(
            (position) => {
                const { latitude, longitude } = position.coords;
                latestLocationRef.current = { lat: latitude, lng: longitude, accuracy: position.coords.accuracy };
                // Don't override manual location selection
                if (!locationOverrideRef.current) {
                    setMapLocation({ latitude, longitude });
                    // Smoothly follow user on map
                    mapRef.current?.animateToRegion(
                        { latitude, longitude, latitudeDelta: 0.008, longitudeDelta: 0.008 },
                        800
                    );
                    // Show "Moving" immediately, then geocode once movement stops
                    setLocationLabel('Moving');
                    if (geocodeDebounceRef.current) clearTimeout(geocodeDebounceRef.current);
                    geocodeDebounceRef.current = setTimeout(() => {
                        void reverseGeocode(latitude, longitude);
                    }, 3000);
                }
            },
            (error) => console.log('[Location] Error:', error.message),
            { enableHighAccuracy: true, distanceFilter: 10, interval: 5000, fastestInterval: 2000 }
        );
        return () => {
            Geolocation.clearWatch(watchId);
            if (geocodeDebounceRef.current) clearTimeout(geocodeDebounceRef.current);
        };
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
        const loc = overrideCoordRef.current ?? (latestLocationRef.current
            ? { lat: latestLocationRef.current.lat, lng: latestLocationRef.current.lng }
            : null);
        triggerSOS(sessionIdRef.current, loc).then(result => {
            if (!result) return;
            navigation.navigate('Timeline', {
                category: 'MEDICAL',
                incidentId: result.incident_id,
                incidentNumber: result.incident_number,
                initialTimeline: [],
                triggerSource: 'immediate',
                locationOverride: locationOverrideLabelRef.current ?? undefined,
            });
        });
    }, [navigation, status]);

    const handleImmediatePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        setStatus('ALERT');
        Vibration.vibrate([0, 500, 200, 500]);
        const loc = overrideCoordRef.current ?? (latestLocationRef.current
            ? { lat: latestLocationRef.current.lat, lng: latestLocationRef.current.lng }
            : null);
        triggerSOS(sessionIdRef.current, loc).then(result => {
            if (!result) return;
            navigation.navigate('Timeline', {
                category: null,
                incidentId: result.incident_id,
                incidentNumber: result.incident_number,
                initialTimeline: [],
                triggerSource: 'immediate',
                locationOverride: locationOverrideLabelRef.current ?? undefined,
            });
        });
    }, [navigation, status, panicActive]);

    const handlePanic = useCallback(() => {
        if (status === 'ALERT' || panicActive) return;
        if (panicTimerRef.current) clearInterval(panicTimerRef.current);
        setPanicActive(true);
        setPanicCountdown(3);
        setSelectedCategory(null);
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
                navigation.navigate('EmergencyActive', { sessionId: sessionIdRef.current, locationOverride: locationOverrideLabelRef.current ?? undefined });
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
    }, []);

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
            locationOverride: locationOverrideLabelRef.current ?? undefined,
            locationOverrideCoords: overrideCoordRef.current ?? undefined,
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
            <View style={[styles.container, { backgroundColor: colors.bgSecondary }]}>
                <StatusBar barStyle={colors.statusBar} />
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
            <View style={[styles.container, { backgroundColor: colors.bg }]}>
                <StatusBar barStyle={colors.statusBar} />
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

    const initialMapRegion = mapLocation
        ? { ...mapLocation, latitudeDelta: 0.008, longitudeDelta: 0.008 }
        : { latitude: 29.7604, longitude: -95.3698, latitudeDelta: 0.04, longitudeDelta: 0.04 };

    return (
        <View style={styles.container}>
            <StatusBar translucent backgroundColor="transparent" barStyle={colors.statusBar} />

            {/* ── Full-Screen Live Map Background ── */}
            <MapView
                ref={mapRef}
                style={StyleSheet.absoluteFillObject}
                provider={PROVIDER_GOOGLE}
                customMapStyle={mode === 'dark' ? DARK_MAP_STYLE : LIGHT_MAP_STYLE}
                initialRegion={initialMapRegion}
                showsUserLocation={false}
                showsMyLocationButton={false}
                showsCompass={false}
                showsTraffic={false}
            >
                {mapLocation && (
                    <>
                        <Circle
                            center={mapLocation}
                            radius={120}
                            fillColor="rgba(16,185,129,0.10)"
                            strokeColor="rgba(16,185,129,0.35)"
                            strokeWidth={1.5}
                        />
                        <Marker
                            key={locationOverride ?? 'gps'}
                            coordinate={mapLocation}
                            anchor={{ x: 0.5, y: 0.6 }}
                            onPress={toggleMarkerExpand}
                        >
                            <View style={styles.mapMarkerContainer}>
                                <Animated.View style={[styles.mapMarkerLine, {
                                    opacity: markerExpandAnim,
                                }]} />
                                <Animated.View style={[styles.mapAvatarCircle, {
                                    transform: [{ translateY: markerExpandAnim.interpolate({ inputRange: [0, 1], outputRange: [36, 0] }) }]
                                }]}>
                                    <View style={styles.mapAvatarInner}>
                                        {avatarUri && !avatarError ? (
                                            <Image
                                                source={{ uri: avatarUri }}
                                                style={styles.mapAvatarImage}
                                                onError={() => setAvatarError(true)}
                                            />
                                        ) : (
                                            <Text style={styles.mapAvatarInitial}>{userName.charAt(0).toUpperCase()}</Text>
                                        )}
                                    </View>
                                </Animated.View>
                                <Animated.View style={[styles.mapFloorDot, {
                                    opacity: markerExpandAnim,
                                    transform: [{ scale: markerExpandAnim.interpolate({ inputRange: [0, 1], outputRange: [0.01, 1] }) }]
                                }]} />
                            </View>
                        </Marker>
                    </>
                )}
            </MapView>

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
                                    locationOverrideLabelRef.current = label;
                                } catch (e) {
                                    setLocationOverride('Custom location');
                                    locationOverrideLabelRef.current = 'Custom location';
                                    console.log("Custom location set", e)
                                }
                                locationOverrideRef.current = true;
                                overrideCoordRef.current = { lat: pickerRegion.latitude, lng: pickerRegion.longitude };
                                setMapLocation({ latitude: pickerRegion.latitude, longitude: pickerRegion.longitude });
                                mapRef.current?.animateToRegion(
                                    { ...pickerRegion, latitudeDelta: 0.008, longitudeDelta: 0.008 },
                                    800
                                );
                                setShowLocationPicker(false);
                            }}
                        >
                            <Icon name="check" size={20} color="#fff" />
                            <Text style={styles.pickerConfirmText}>Confirm Location</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </Modal>

            {/* ── Top Bar (glass) ── */}
            <View style={styles.topBar}>
                <View style={styles.topBarRow}>
                    <View style={styles.topBarLeft}>
                        <Icon name="shield" size={18} color={colors.text} />
                        <Text style={styles.topBarLogo}>Shield</Text>
                    </View>
                    <TouchableOpacity onPress={() => navigation.navigate('Settings')} style={styles.avatarBtn}>
                        <Icon name="settings" size={22} color={colors.textMuted} />
                    </TouchableOpacity>
                </View>

                <View style={styles.topBarDivider} />

                <View style={styles.locationRow}>
                    <Icon name="location-on" size={13} color={colors.isDark ? 'white' : 'black'} />
                    <Text style={styles.locationText} numberOfLines={1}>
                        {(locationOverride || locationLabel).toUpperCase()}
                    </Text>
                    <TouchableOpacity
                        style={styles.editLocationBtn}
                        onPress={() => {
                            const loc = latestLocationRef.current;
                            setPickerRegion(loc ? {
                                latitude: loc.lat, longitude: loc.lng,
                                latitudeDelta: 0.008, longitudeDelta: 0.008,
                            } : { latitude: 29.7604, longitude: -95.3698, latitudeDelta: 0.008, longitudeDelta: 0.008 });
                            setShowLocationPicker(true);
                        }}
                        activeOpacity={0.7}
                    >
                        <Icon name="map" size={11} color={colors.isDark ? 'white' : 'black'} />
                        <Text style={styles.editLocationText}>Edit</Text>
                    </TouchableOpacity>
                </View>
            </View>

            {/* ── Enter Safe Mode (below top bar) ── */}
            <TouchableOpacity style={styles.safeModePill} onPress={handleUnsafeToggle} activeOpacity={0.85}>
                <Icon name="visibility" size={14} color="#79AE6F" />
                <Text style={styles.safeModePillText}>Enter Safe Mode</Text>
            </TouchableOpacity>

            {/* ── Bottom: Hold Buttons ── */}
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

// ── Styles ─────────────────────────────────────────────

const LIGHT_MAP_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#f5f5f5' }] },
    { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#616161' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#f5f5f5' }] },
    { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#334155' }] },
    { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#757575' }] },
    { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#e5f5e0' }] },
    { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#5a7a5a' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
    { featureType: 'road.arterial', elementType: 'labels.text.fill', stylers: [{ color: '#757575' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#dadada' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#616161' }] },
    { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#9e9e9e' }] },
    { featureType: 'transit.line', elementType: 'geometry', stylers: [{ color: '#e5e5e5' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#bde0f0' }] },
    { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#4b7fa8' }] },
];

const DARK_MAP_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#0d1117' }] },
    { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#4a5568' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#0d1117' }] },
    { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#1a1f2e' }] },
    { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
    { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#374151' }] },
    { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#0a190f' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1e293b' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#111827' }] },
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#475569' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2d3748' }] },
    { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1a202c' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#6b7280' }] },
    { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#111827' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#070d18' }] },
    { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#1e3a5f' }] },
];

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bg,
        },

        // ── Map user marker ──
        mapMarkerContainer: {
            alignItems: 'center',
            width: 60,
            height: 100, // Allow space for the avatar, connecting line, and base dot
        },
        mapFloorDot: {
            position: 'absolute',
            bottom: 30,
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: '#10b981',
            borderWidth: 2.5,
            borderColor: '#ffffff',
            zIndex: 2,
        },
        mapMarkerLine: {
            position: 'absolute',
            bottom: 30,
            width: 2,
            height: 30,
            backgroundColor: 'rgba(16,185,129,0.3)',
            zIndex: 1,
        },
        mapAvatarCircle: {
            position: 'absolute',
            top: 0,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: '#ffffff',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 3,
        },
        mapAvatarInner: {
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: '#10b981',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
        },
        mapAvatarImage: {
            width: 36,
            height: 36,
            borderRadius: 18,
        },
        mapAvatarInitial: {
            fontSize: 16,
            fontWeight: '800',
            color: '#ffffff',
            letterSpacing: 0.5,
        },

        // ── Top bar (glass) ──
        topBar: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            flexDirection: 'column',
            paddingTop: 58,
            paddingHorizontal: 20,
            paddingBottom: 14,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.85)' : 'rgba(248,250,252,0.92)',
            borderBottomWidth: 1,
            borderBottomColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)',
            zIndex: 20,
        },
        topBarRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
        },
        topBarDivider: {
            height: 1,
            backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
            marginVertical: 12,
        },
        locationBlock: {
            gap: 10,
        },
        editLocationBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 3,
            borderRadius: 10,
            borderWidth: 0.6,
            borderColor: 'orange', 
            paddingHorizontal: 8,
            paddingVertical: 3,
        },
        editLocationText: {
            fontSize: 10,
            fontWeight: '600',
            color: colors.isDark ? 'white' : 'black', // amber-700 in light mode for proper contrast
            letterSpacing: 0.3,
        },
        topBarLeft: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
        },
        topBarLogo: {
            fontSize: 18,
            fontWeight: '800',
            color: colors.text,
            letterSpacing: 0.5,
        },
        avatarBtn: {
            padding: 4,
        },

        // ── Identity card (glass, absolute) ──
        identityCard: {
            position: 'absolute',
            top: 130,
            left: 16,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.82)' : 'rgba(255,255,255,0.92)',
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.10)',
            paddingHorizontal: 16,
            paddingVertical: 14,
            maxWidth: 220,
            zIndex: 15,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: 0.5,
            shadowRadius: 12,
            elevation: 10,
        },
        identityName: {
            fontSize: 20,
            fontWeight: '800',
            color: colors.text,
            marginBottom: 4,
        },
        identityStatusRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            marginBottom: 8,
        },
        statusDot: {
            width: 7,
            height: 7,
            borderRadius: 3.5,
        },
        identityStatusText: {
            fontSize: 11,
            fontWeight: '800',
            letterSpacing: 1,
        },
        locationRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginTop: 4,
        },
        locationText: {
            fontSize: 11,
            color: colors.isDark ? 'white' : 'black', // amber-700 in light mode for proper contrast
            fontWeight: '600',
            letterSpacing: 0.4,
            flex: 1,
        },

        // ── Safe Mode pill (below top bar) ──
        safeModePill: {
            position: 'absolute',
            bottom: 140,
            alignSelf: 'center',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.82)' : 'rgba(255,255,255,0.90)',
            borderRadius: 20,
            borderWidth: 1,
            borderColor: 'rgba(121,174,111,0.35)',
            paddingHorizontal: 14,
            paddingVertical: 9,
            zIndex: 15,
        },
        safeModePillText: {
            fontSize: 13,
            fontWeight: '700',
            color: '#79AE6F',
            letterSpacing: 0.3,
            marginLeft: 4,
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
        overlayCountdown: { fontSize: 64, fontWeight: '900', color: colors.text },
        overlayTitle: { fontSize: 22, fontWeight: '900', letterSpacing: 2, marginBottom: 6 },
        overlaySubtitle: { fontSize: 16, color: colors.textSecondary, marginBottom: 16 },
        overlayDescription: { fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, marginBottom: 32 },
        overlayActionBtn: {
            flexDirection: 'row', alignItems: 'center', gap: 10,
            paddingVertical: 18, paddingHorizontal: 40, borderRadius: 14, borderWidth: 2,
        },
        overlayActionText: { fontSize: 15, fontWeight: '800', letterSpacing: 1 },
        cancelPanicBtn: { paddingVertical: 18, paddingHorizontal: 60, borderRadius: 14, borderWidth: 2, borderColor: colors.borderStrong },
        cancelPanicText: { fontSize: 16, fontWeight: '800', color: colors.text, letterSpacing: 2 },

        sliderBar: {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            paddingHorizontal: 20,
            paddingBottom: 44,
            paddingTop: 24,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.88)' : 'rgba(248,250,252,0.95)',
            borderTopWidth: 1,
            borderTopColor: colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)',
            alignItems: 'center',
            zIndex: 20,
        },
        sliderTrack: {
            width: 300,
            height: 64,
            borderRadius: 32,
            backgroundColor: 'rgba(239,68,68,0.08)',
            borderWidth: 1.5,
            borderColor: 'rgba(239,68,68,0.30)',
            justifyContent: 'center',
            overflow: 'hidden',
        },
        sliderLabel: {
            position: 'absolute', width: '100%', textAlign: 'center',
            fontSize: 14, fontWeight: '700', color: 'rgba(239,68,68,0.65)', letterSpacing: 1,
        },
        sliderEndIcon: { position: 'absolute', right: 20 },
        sliderRow: {
            flexDirection: 'row',
            gap: 8,
            alignItems: 'center',
            justifyContent: 'center',
        },
    });
}