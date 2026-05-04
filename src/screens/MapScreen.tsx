import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    Vibration,
    Linking,
    Platform,
    Dimensions,
    Image,
} from 'react-native';
import MapView, { Marker, Circle, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import Geolocation from '@react-native-community/geolocation';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IncidentCategory, LocationData } from '../types';
import { call911 } from '../utils/emergencyCall';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import HoldButton from '../components/HoldButton';
import FeedbackButton from '../components/FeedbackButton';
import { api } from '../utils/apiClient';

// ── Types ──────────────────────────────────────────────

type RootStackParamList = {
    Timeline: { category: IncidentCategory; incidentId: string; initialTimeline: any[] };
    Map: { category: IncidentCategory; incidentId: string; incidentNumber?: string; incidentLocation?: LocationData };
    LoneWorker: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'Map'>;

type MapMode = 'standard' | 'satellite' | 'hybrid';
type MovementState = 'stationary' | 'walking' | 'running' | 'driving';

const { width } = Dimensions.get('window');

function getMovementState(speed: number | null): MovementState {
    if (speed === null || speed < 0) return 'stationary';
    if (speed < 0.5) return 'stationary';
    if (speed < 2.5) return 'walking';
    if (speed < 6) return 'running';
    return 'driving';
}

const MOVEMENT_ICON: Record<MovementState, string> = {
    stationary: 'person',
    walking: 'directions-walk',
    running: 'directions-run',
    driving: 'directions-car',
};

const MOVEMENT_COLOR: Record<MovementState, string> = {
    stationary: '#64748b',
    walking: '#10b981',
    running: '#f59e0b',
    driving: '#3b82f6',
};

// ── Dark Map Style (Google) ────────────────────────────

const DARK_MAP_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#0d1117' }] },
    { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#4a5568' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#0d1117' }] },
    { featureType: 'administrative', elementType: 'geometry', stylers: [{ color: '#1a1f2e' }] },
    { featureType: 'administrative.country', elementType: 'labels.text.fill', stylers: [{ color: '#6b7280' }] },
    { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
    { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#374151' }] },
    { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#0a190f' }] },
    { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#1a4a2e' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1e293b' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#111827' }] },
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#475569' }] },
    { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#1e293b' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2d3748' }] },
    { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#1a202c' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#6b7280' }] },
    { featureType: 'road.local', elementType: 'labels.text.fill', stylers: [{ color: '#374151' }] },
    { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#111827' }] },
    { featureType: 'transit.station', elementType: 'labels.text.fill', stylers: [{ color: '#374151' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#070d18' }] },
    { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#1e3a5f' }] },
];

// ── Component ──────────────────────────────────────────

export default function MapScreen({ route, navigation }: Props) {
    const { category, incidentId, incidentNumber, incidentLocation } = route.params;
    const mapRef = useRef<MapView>(null);
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const { colors } = useTheme();
    const { authState } = useAuth();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
    const [locationError, setLocationError] = useState<string | null>(null);
    const [mapMode, setMapMode] = useState<MapMode>('standard');
    const [showPanel] = useState(true);
    const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
    const [userSpeed, setUserSpeed] = useState<number | null>(null);

    // ── User avatar ──────────────────────────────────────
    const [avatarUri, setAvatarUri] = useState<string | null>(null);
    const [avatarError, setAvatarError] = useState(false);
    const userName = authState.responderProfile?.name || 'You';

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

    // Incident location: use prop if available, otherwise fall back to the user's
    // current GPS position (the location they were at when the incident was created).
    // Never fall back to a hardcoded coordinate — show nothing until we have real data.
    const incidentLat = incidentLocation?.latitude ?? userLocation?.latitude ?? null;
    const incidentLng = incidentLocation?.longitude ?? userLocation?.longitude ?? null;
    const incidentAddress = incidentLocation?.address ?? 'Incident Location';
    const hasIncidentLocation = incidentLat !== null && incidentLng !== null;

    const categoryColor =
        category === 'MEDICAL' ? '#ef4444' :
            category === 'FIRE' ? '#f97316' :
                '#3b82f6';

    // ── Live location ────────────────────────────────────
    useEffect(() => {
        // Request permission first (iOS requires this before any location call)
        Geolocation.requestAuthorization();

        // Get an immediate fix so the panel doesn't sit on "Acquiring..."
        Geolocation.getCurrentPosition(
            (pos) => {
                const { latitude, longitude, accuracy } = pos.coords;
                setUserLocation({ latitude, longitude });
                setAccuracyMeters(Math.round(accuracy));
                setLocationError(null);
            },
            (err) => {
                console.warn('[MapScreen] getCurrentPosition error:', err);
                setLocationError('Enable location in Settings');
            },
            { enableHighAccuracy: true, timeout: 10000 }
        );

        // Continue watching for live updates
        const watchId = Geolocation.watchPosition(
            (pos) => {
                const { latitude, longitude, accuracy, speed } = pos.coords;
                setUserLocation({ latitude, longitude });
                setAccuracyMeters(Math.round(accuracy));
                setUserSpeed(speed ?? null);
                setLocationError(null);
            },
            (err) => {
                console.warn('[MapScreen] Location error:', err);
                setLocationError('Location unavailable');
            },
            {
                enableHighAccuracy: true,
                distanceFilter: 5,
                interval: 4000,
                fastestInterval: 2000,
            }
        );

        return () => Geolocation.clearWatch(watchId);
    }, []);


    // ── Pulse animation ──────────────────────────────────
    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.3, duration: 1000, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 1000, useNativeDriver: true }),
            ])
        );
        pulse.start();
        return () => pulse.stop();
    }, []);

    // ── Recenter on user ─────────────────────────────────
    const handleRecenter = useCallback(() => {
        if (!userLocation) return;
        Vibration.vibrate(30);
        mapRef.current?.animateToRegion(
            {
                latitude: userLocation.latitude,
                longitude: userLocation.longitude,
                latitudeDelta: 0.01,
                longitudeDelta: 0.01,
            },
            600
        );
    }, [userLocation]);

    // ── Fit both markers ─────────────────────
    const handleFitAll = useCallback(() => {
        Vibration.vibrate(30);
        const coords: { latitude: number; longitude: number }[] = [];
        if (hasIncidentLocation) coords.push({ latitude: incidentLat!, longitude: incidentLng! });
        if (userLocation) coords.push(userLocation);
        if (coords.length === 0) return;
        mapRef.current?.fitToCoordinates(coords, {
            edgePadding: { top: 100, right: 60, bottom: 280, left: 60 },
            animated: true,
        });
    }, [userLocation, incidentLat, incidentLng, hasIncidentLocation]);

    // ── Open in Maps app ─────────────────────────────────
    const openDirections = useCallback(async () => {
        const googleMapsUrl = Platform.select({
            ios: `comgooglemaps://?daddr=${incidentLat},${incidentLng}&directionsmode=driving`,
            android: `google.navigation:q=${incidentLat},${incidentLng}&mode=d`,
        })!;
        const appleMapsUrl = `maps://?daddr=${incidentLat},${incidentLng}&dirflg=d`;
        const webFallback = `https://maps.google.com/maps?daddr=${incidentLat},${incidentLng}`;

        try {
            const supported = await Linking.canOpenURL(googleMapsUrl);
            if (supported) { await Linking.openURL(googleMapsUrl); return; }
            if (Platform.OS === 'ios') {
                const appleSupported = await Linking.canOpenURL(appleMapsUrl);
                await Linking.openURL(appleSupported ? appleMapsUrl : webFallback);
                return;
            }
            await Linking.openURL(webFallback);
        } catch {
            await Linking.openURL(webFallback);
        }
    }, [incidentLat, incidentLng]);

    // ── Build route polyline (user → incident) ───────
    const routeCoords =
        userLocation && hasIncidentLocation
            ? [
                userLocation,
                {
                    latitude: (userLocation.latitude + incidentLat!) / 2 + 0.002,
                    longitude: (userLocation.longitude + incidentLng!) / 2,
                },
                { latitude: incidentLat!, longitude: incidentLng! },
            ]
            : [];

    // Initial region: prefer incident location, then user location, then a safe default
    const initialRegion = hasIncidentLocation
        ? { latitude: incidentLat!, longitude: incidentLng!, latitudeDelta: 0.025, longitudeDelta: 0.025 }
        : userLocation
            ? { latitude: userLocation.latitude, longitude: userLocation.longitude, latitudeDelta: 0.025, longitudeDelta: 0.025 }
            : { latitude: 37.7749, longitude: -122.4194, latitudeDelta: 0.05, longitudeDelta: 0.05 };

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} translucent backgroundColor="transparent" />

            {/* ── Full-screen Map ── */}
            <MapView
                ref={mapRef}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                provider={PROVIDER_GOOGLE}
                customMapStyle={colors.isDark && mapMode === 'standard' ? DARK_MAP_STYLE : undefined}
                mapType={mapMode === 'standard' ? 'standard' : mapMode}
                initialRegion={initialRegion}
                showsUserLocation={false}
                showsMyLocationButton={false}
                showsCompass={false}
                showsScale={false}
                showsTraffic={false}
                rotateEnabled={true}
                pitchEnabled={true}
            >
                {/* Incident circles & marker – only shown when we have a real location */}
                {hasIncidentLocation && (
                    <>
                        <Circle
                            center={{ latitude: incidentLat!, longitude: incidentLng! }}
                            radius={180}
                            fillColor={`${categoryColor}22`}
                            strokeColor={`${categoryColor}88`}
                            strokeWidth={2}
                        />
                        <Circle
                            center={{ latitude: incidentLat!, longitude: incidentLng! }}
                            radius={60}
                            fillColor={`${categoryColor}44`}
                            strokeColor={categoryColor}
                            strokeWidth={1.5}
                        />
                        <Marker
                            coordinate={{ latitude: incidentLat!, longitude: incidentLng! }}
                            title={String(category)}
                            description={incidentAddress}
                            anchor={{ x: 0.5, y: 0.5 }}
                        >
                            <View style={[styles.incidentMarker, { backgroundColor: categoryColor }]}>
                                <Icon
                                    name={
                                        category === 'MEDICAL' ? 'local-hospital' :
                                            category === 'FIRE' ? 'local-fire-department' :
                                                'crisis-alert'
                                    }
                                    size={22}
                                    color="#fff"
                                />
                            </View>
                        </Marker>
                    </>
                )}

                {/* User location marker */}
                {userLocation && (
                    <>
                        {/* Accuracy circle */}
                        {accuracyMeters && accuracyMeters < 500 && (
                            <Circle
                                center={userLocation}
                                radius={accuracyMeters}
                                fillColor="rgba(16,185,129,0.08)"
                                strokeColor="rgba(16,185,129,0.3)"
                                strokeWidth={1}
                                zIndex={1}
                            />
                        )}
                        <Marker
                            coordinate={userLocation}
                            title="Your Location"
                            anchor={{ x: 0.5, y: 1 }}
                            zIndex={1}
                        >
                            <View style={styles.userMarkerContainer}>
                                <View style={{ position: 'relative' }}>
                                    <View style={styles.userAvatarCircle}>
                                        <View style={styles.userAvatarInner}>
                                            {avatarUri && !avatarError ? (
                                                <Image
                                                    source={{ uri: avatarUri }}
                                                    style={styles.userAvatarImage}
                                                    onError={() => setAvatarError(true)}
                                                />
                                            ) : (
                                                <Text style={styles.userAvatarInitial}>
                                                    {userName.charAt(0).toUpperCase()}
                                                </Text>
                                            )}
                                        </View>
                                    </View>
                                    {(() => {
                                        const state = getMovementState(userSpeed);
                                        return (
                                            <View style={[styles.movementBadge, { backgroundColor: MOVEMENT_COLOR[state] }]}>
                                                <Icon name={MOVEMENT_ICON[state]} size={10} color="#fff" />
                                            </View>
                                        );
                                    })()}
                                </View>
                                <View style={styles.userMarkerLine} />
                                <View style={styles.userFloorDot} />
                            </View>
                        </Marker>

                        {/* Route line */}
                        {routeCoords.length > 0 && (
                            <Polyline
                                coordinates={routeCoords}
                                strokeColor={categoryColor}
                                strokeWidth={3}
                                lineDashPattern={[8, 6]}
                            />
                        )}
                    </>
                )}
            </MapView>

            {/* ── Header overlay ── */}
            <View style={[styles.header, { borderBottomColor: categoryColor + '66' }]}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerIconBtn}>
                    <Icon name="arrow-back-ios" size={22} color={colors.text} />
                </TouchableOpacity>

                <View style={styles.headerCenter}>
                    {category && (
                        <View style={[styles.categoryChip, { backgroundColor: categoryColor + '22', borderColor: categoryColor + '55' }]}>
                            <View style={[styles.categoryDot, { backgroundColor: categoryColor }]} />
                            <Text style={[styles.categoryChipText, { color: categoryColor }]}>{category}</Text>
                        </View>
                    )}
                    {(incidentNumber || incidentId) && (
                        <Text style={styles.incidentIdText}>#{incidentNumber || incidentId}</Text>
                    )}
                </View>

                <TouchableOpacity onPress={openDirections} style={styles.headerIconBtn}>
                    <Icon name="directions" size={22} color="#3b82f6" />
                </TouchableOpacity>
            </View>

            {/* ── Floating right controls ── */}
            <View style={styles.floatingControls}>
                <TouchableOpacity style={styles.controlBtn} onPress={handleRecenter}>
                    <Icon name="my-location" size={20} color={userLocation ? colors.accentGreen : colors.textMuted} />
                </TouchableOpacity>
                <TouchableOpacity style={styles.controlBtn} onPress={handleFitAll}>
                    <Icon name="fit-screen" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
                <FeedbackButton screenName="Map" />
                <TouchableOpacity
                    style={styles.controlBtn}
                    onPress={() => {
                        const modes: MapMode[] = ['standard', 'satellite', 'hybrid'];
                        const next = modes[(modes.indexOf(mapMode) + 1) % modes.length];
                        setMapMode(next);
                        Vibration.vibrate(30);
                    }}
                >
                    <Icon
                        name={mapMode === 'satellite' ? 'satellite' : mapMode === 'hybrid' ? 'layers' : 'map'}
                        size={20}
                        color={colors.textSecondary}
                    />
                </TouchableOpacity>
            </View>

            {/* ── GPS status pill ── */}
            {userLocation ? (
                <View style={styles.gpsPill}>
                    <View style={styles.gpsDot} />
                    <Text style={styles.gpsPillText}>
                        GPS {accuracyMeters ? `±${accuracyMeters}m` : 'active'}
                    </Text>
                </View>
            ) : (
                <View style={[styles.gpsPill, { borderColor: '#ef444444' }]}>
                    <View style={[styles.gpsDot, { backgroundColor: '#ef4444' }]} />
                    <Text style={[styles.gpsPillText, { color: '#ef4444' }]}>
                        {locationError ?? 'Acquiring GPS...'}
                    </Text>
                </View>
            )}

            {/* ── Panel toggle ── */}
            {/* <TouchableOpacity
                style={[
                    styles.panelToggle,
                    { bottom: showPanel ? 216 : 20 },
                ]}
                onPress={() => setShowPanel(v => !v)}
                activeOpacity={0.8}
            >
                <Icon name={showPanel ? 'keyboard-arrow-down' : 'keyboard-arrow-up'} size={22} color={colors.textMuted} />
            </TouchableOpacity> */}

            {/* ── Bottom info panel ── */}
            {showPanel && (
                <View style={styles.panel}>
                    {/* Incident location row */}
                    <View style={styles.panelRow}>
                        <View style={[styles.panelIconWrap, { backgroundColor: categoryColor + '18' }]}>
                            <Icon name="place" size={18} color={categoryColor} />
                        </View>
                        <View style={styles.panelRowText}>
                            <Text style={styles.panelRowTitle}>Incident Location</Text>
                            <Text style={styles.panelRowSub} numberOfLines={1}>{incidentAddress}</Text>
                        </View>
                    </View>

                    {/* Your location row */}
                    <View style={[styles.panelRow, styles.panelRowBorder]}>
                        <View style={[styles.panelIconWrap, { backgroundColor: '#10b98118' }]}>
                            <Icon name="person-pin-circle" size={18} color="#10b981" />
                        </View>
                        <View style={styles.panelRowText}>
                            <Text style={styles.panelRowTitle}>Your Location</Text>
                            <Text style={styles.panelRowSub}>
                                {userLocation
                                    ? `Unknown Location: ${userLocation.latitude.toFixed(5)}, ${userLocation.longitude.toFixed(5)}`
                                    : 'Acquiring...'}
                            </Text>
                        </View>
                        {userLocation && (
                            <TouchableOpacity onPress={handleRecenter} style={styles.panelRecenterBtn}>
                                <Icon name="my-location" size={16} color="#10b981" />
                            </TouchableOpacity>
                        )}
                    </View>

                    {/* Actions row */}
                    <View style={styles.panelActions}>
                        <TouchableOpacity style={[styles.panelActionBtn, { borderColor: categoryColor + '55' }]} onPress={openDirections}>
                            <Icon name="navigation" size={18} color={categoryColor} />
                            <Text style={[styles.panelActionText, { color: categoryColor }]}>Directions</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={styles.panelActionBtn} onPress={handleFitAll}>
                            <Icon name="fit-screen" size={18} color={colors.textSecondary} />
                            <Text style={styles.panelActionText}>Fit All</Text>
                        </TouchableOpacity>
                    </View>
                    <View style={styles.panelCall911}>
                        <HoldButton
                            label="CALL 911"
                            icon="phone"
                            color="#ef4444"
                            width={width - 32}
                            onComplete={() => call911()}
                        />
                    </View>
                </View>
            )}
        </View>
    );
}

// ── Styles ─────────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    const glassBase = colors.isDark ? 'rgba(10,15,26,' : 'rgba(248,250,252,';
    const overlayBorder = colors.isDark ? 'rgba(255,255,255,0.07)' : colors.border;
    const controlBg = colors.isDark ? 'rgba(10,15,26,0.85)' : 'rgba(248,250,252,0.92)';
    const controlBorder = colors.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';

    return StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: colors.bg,
    },

    // Header
    header: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 54,
        paddingHorizontal: 16,
        paddingBottom: 14,
        backgroundColor: `${glassBase}0.92)`,
        borderBottomWidth: 1,
        zIndex: 10,
    },
    headerIconBtn: {
        width: 30,
        height: 30,
        borderRadius: 21,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerCenter: {
        alignItems: 'center',
        gap: 4,
    },
    categoryChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 20,
        borderWidth: 1,
    },
    categoryDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    categoryChipText: {
        fontSize: 12,
        fontWeight: '800',
        letterSpacing: 1,
    },
    incidentIdText: {
        fontSize: 11,
        color: colors.textMuted,
        fontFamily: 'monospace',
        fontWeight: '700'
    },

    // Floating controls (right)
    floatingControls: {
        position: 'absolute',
        right: 14,
        top: 130,
        gap: 8,
        zIndex: 10,
    },
    controlBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: controlBg,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: controlBorder,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: colors.isDark ? 0.4 : 0.12,
        shadowRadius: 4,
        elevation: 4,
    },

    // GPS pill
    gpsPill: {
        position: 'absolute',
        left: 14,
        top: 130,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: controlBg,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: `${colors.accentGreen}4D`,
        zIndex: 10,
    },
    gpsDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        backgroundColor: colors.accentGreen,
    },
    gpsPillText: {
        fontSize: 11,
        fontWeight: '700',
        color: colors.accentGreen,
        letterSpacing: 0.3,
    },

    panelToggle: {
        position: 'absolute',
        bottom: 20, // overridden inline
        alignSelf: 'center',
        width: 40,
        height: 24,
        borderRadius: 12,
        backgroundColor: controlBg,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 11,
        borderWidth: 1,
        borderColor: overlayBorder,
    },

    // Bottom panel
    panel: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        backgroundColor: `${glassBase}0.97)`,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        borderTopWidth: 1,
        borderColor: overlayBorder,
        paddingTop: 16,
        paddingBottom: 36,
        paddingHorizontal: 16,
        zIndex: 10,
    },
    panelRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 12,
        gap: 12,
    },
    panelRowBorder: {
        borderTopWidth: 1,
        borderTopColor: colors.borderSubtle,
    },
    panelIconWrap: {
        width: 38,
        height: 38,
        borderRadius: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    panelRowText: { flex: 1 },
    panelRowTitle: {
        fontSize: 13,
        fontWeight: '700',
        color: colors.text,
        marginBottom: 3,
    },
    panelRowSub: {
        fontSize: 11,
        color: colors.textMuted,
    },
    panelRecenterBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: `${colors.accentGreen}15`,
        alignItems: 'center',
        justifyContent: 'center',
    },

    // Panel action buttons
    panelActions: {
        flexDirection: 'row',
        gap: 8,
        marginTop: 14,
        borderTopWidth: 1,
        borderTopColor: colors.borderSubtle,
        paddingTop: 14,
    },
    panelActionBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: colors.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
        borderWidth: 1,
        borderColor: colors.border,
    },
    panelActionText: {
        fontSize: 12,
        fontWeight: '700',
        color: colors.textSecondary,
    },
    panelCall911: {
        marginTop: 10,
    },

    // Map markers
    incidentMarker: {
        width: 50,
        height: 50,
        borderRadius: 25,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 3,
        borderColor: '#fff',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.4,
        shadowRadius: 6,
        elevation: 8,
    },
    userMarkerContainer: {
        alignItems: 'center',
        width: 56,
    },
    userAvatarCircle: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: '#ffffff',
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.35,
        shadowRadius: 4,
        elevation: 5,
    },
    userAvatarInner: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: colors.accentGreen,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
    },
    userAvatarImage: {
        width: 36,
        height: 36,
        borderRadius: 18,
    },
    userAvatarInitial: {
        fontSize: 16,
        fontWeight: '800',
        color: '#ffffff',
        letterSpacing: 0.5,
    },
    userMarkerLine: {
        width: 2,
        height: 10,
        backgroundColor: `${colors.accentGreen}80`,
    },
    movementBadge: {
        position: 'absolute',
        bottom: -2,
        right: -2,
        width: 18,
        height: 18,
        borderRadius: 9,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
        borderColor: '#ffffff',
    },
    userFloorDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: colors.accentGreen,
        borderWidth: 2,
        borderColor: '#ffffff',
    },
});
}


