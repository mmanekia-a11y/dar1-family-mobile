import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
    View,
    Text,
    Image,
    TouchableOpacity,
    ScrollView,
    StyleSheet,
    StatusBar,
    Vibration,
    Linking,
    Platform,
    Alert,
    AppState,
} from 'react-native';
import MapView, { Marker, Circle, PROVIDER_GOOGLE } from 'react-native-maps';
import Geolocation from '@react-native-community/geolocation';
import Config from 'react-native-config';
import notifee, { AndroidImportance } from '@notifee/react-native';
import { useLocation } from '../utils/useLocation';
import { isAlwaysAllowLocation, openAppSettings } from '../utils/locationService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getCircleMembers } from '../utils/circleApi';
import {
    getMyMonitoringProfile,
    updateMyMonitoringProfile,
    type GeofenceConfig,
} from '../utils/preferencesApi';
import type { CircleMember } from '../types';

// ── Palettes (mirrors HomeScreen) ───────────────────
const DARK = {
    bg:            '#191B21',
    border:        'rgba(255,255,255,0.07)',
    text:          '#FFFFFF',
    textSec:       '#6B7280',
    icon:          'rgba(255,255,255,0.78)',
    green:         '#22C55E',
    blue:          '#3B82F6',
    red:           '#EF4444',
    amber:         '#F59E0B',
    panelBg:       'rgba(25,27,33,0.97)',
    controlBg:     'rgba(10,15,26,0.85)',
    controlBorder: 'rgba(255,255,255,0.10)',
} as const;

const LIGHT = {
    bg:            '#f7f7f7',
    border:        'rgba(0,0,0,0.08)',
    text:          '#0F172A',
    textSec:       '#6B7280',
    icon:          'rgba(0,0,0,0.65)',
    green:         '#22C55E',
    blue:          '#3B82F6',
    red:           '#EF4444',
    amber:         '#F59E0B',
    panelBg:       'rgba(248,250,252,0.97)',
    controlBg:     'rgba(248,250,252,0.92)',
    controlBorder: 'rgba(0,0,0,0.08)',
} as const;

type Palette = Record<keyof typeof DARK, string>;

// ── Dark map style (matches MapScreen) ────────────────────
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

const AVATAR_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0891B2'];

// Presets stored in meters, chosen to represent 300 ft / 500 ft / ¼ mi / ½ mi / 1 mi
const RADIUS_PRESETS = [91, 152, 402, 805, 1609];

// Location freshness thresholds
const FRESH_LOCATION_MINUTES = 10;
const STALE_LOCATION_MINUTES = 60;

// How often to re-fetch circle members' locations while this screen is open
const MEMBER_REFRESH_INTERVAL_MS = 5_000;

// Throttle reverse-geocoding calls (own + members) — the raw GPS watcher can
// fire every few seconds, but a street address doesn't need refreshing that
// often, and each call is a billed Google Geocoding API request.
const REVERSE_GEOCODE_MIN_INTERVAL_MS = 30_000;
const REVERSE_GEOCODE_MIN_DISTANCE_M = 50;

// Safe Zone (geofence) is hidden for now — flip to re-enable. Code is left in
// place intentionally; nothing here has been removed.
const SAFE_ZONE_ENABLED = false;

type RootStackParamList = {
    Home:     undefined;
    Location: undefined;
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Location'>;
};

type MapMode = 'standard' | 'satellite' | 'hybrid';
const MAP_MODES: MapMode[] = ['standard', 'satellite', 'hybrid'];
const MAP_MODE_ICON: Record<MapMode, string> = {
    standard: 'map',
    satellite: 'satellite',
    hybrid: 'layers',
};

// ── Helpers ───────────────────────────────────────────────

function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a =
        Math.sin(Δφ / 2) ** 2 +
        Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatRadius(meters: number): string {
    const ft = meters * 3.28084;
    if (ft < 1000) {
        return `${Math.round(ft / 50) * 50} ft`; // snap to nearest 50 ft
    }
    const mi = ft / 5280;
    if (Math.abs(mi - 0.25) < 0.05) return '¼ mi';
    if (Math.abs(mi - 0.5)  < 0.05) return '½ mi';
    if (Math.abs(mi - 0.75) < 0.05) return '¾ mi';
    return mi >= 10 ? `${Math.round(mi)} mi` : `${mi.toFixed(1)} mi`;
}

// Mirrors the dashboard's profileImageSrc / mobile's profileImageUri — profile_picture
// comes back as raw base64 (no data: prefix) or already as a data:/http(s) URL.
function profileImageUri(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (raw.startsWith('data:') || raw.startsWith('http')) return raw;
    if (raw.startsWith('/9j/'))   return `data:image/jpeg;base64,${raw}`;
    if (raw.startsWith('iVBOR')) return `data:image/png;base64,${raw}`;
    if (raw.startsWith('R0lGO')) return `data:image/gif;base64,${raw}`;
    console.warn(`[Location] profile_picture didn't match a known format (prefix="${raw.slice(0, 12)}"), guessing jpeg`);
    return `data:image/jpeg;base64,${raw}`;
}

// Returns age of the member's last known location in minutes, or null if unknown.
// Falls back to last_heartbeat.reported_at when location has no timestamp.
function getLocationAgeMinutes(m: CircleMember): number | null {
    const ts = m.last_location?.updated_at ?? m.last_heartbeat?.reported_at ?? null;
    if (!ts) return null;
    return (Date.now() - new Date(ts).getTime()) / 60000;
}

// Short "updated N ago" label for a location age in minutes.
function formatLocationAge(ageMinutes: number | null): string {
    if (ageMinutes === null) return 'No location';
    if (ageMinutes < 1) return 'Just now';
    if (ageMinutes < 60) return `${Math.round(ageMinutes)}m ago`;
    const hours = ageMinutes / 60;
    if (hours < 24) return `${Math.round(hours)}h ago`;
    return `${Math.round(hours / 24)}d ago`;
}

async function showGeofenceBreachNotification(fenceName: string): Promise<void> {
    try {
        if (Platform.OS === 'android') {
            await notifee.createChannel({
                id: 'geofence_alerts',
                name: 'Safe Zone Alerts',
                importance: AndroidImportance.HIGH,
            });
        }
        await notifee.displayNotification({
            id: 'geofence_breach',
            title: 'You\'ve left your safe zone',
            body: `You moved outside the "${fenceName}" boundary. Your family has been notified.`,
            android: {
                channelId: 'geofence_alerts',
                importance: AndroidImportance.HIGH,
                smallIcon: 'ic_launcher',
                pressAction: { id: 'default' },
                color: '#EF4444',
            },
        });
    } catch { /* non-fatal */ }
}

// ── Component ─────────────────────────────────────────────

export default function LocationScreen({ navigation }: Props) {
    const mapRef  = useRef<MapView>(null);
    const insets  = useSafeAreaInsets();
    const { mode } = useTheme();
    const { activeMembership } = useAuth();
    const T: Palette = mode === 'light' ? LIGHT : DARK;
    const isDark  = mode === 'dark';
    const styles  = useMemo(() => makeStyles(T, isDark), [T, isDark]);

    const [userLocation, setUserLocation]     = useState<{ latitude: number; longitude: number } | null>(null);
    const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
    const [mapMode, setMapMode]               = useState<MapMode>('standard');
    const [locationError, setLocationError]   = useState<string | null>(null);
    const [locationLabel, setLocationLabel]   = useState<string | null>(null);
    const [members, setMembers]               = useState<CircleMember[]>([]);
    const [membersError, setMembersError]     = useState(false);
    const [focusedMemberId, setFocusedMemberId] = useState<string | null>(null);
    const [memberAddress, setMemberAddress]   = useState<Record<string, string>>({});
    const hasFittedRef  = useRef(false);
    const fitTimerRef   = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Whether the camera should keep tracking your own live position — on
    // until you pan the map yourself or focus on a member, restored by
    // recenter/unfocus. Refs (not state) so updates don't need a re-render.
    const isFollowingMeRef = useRef(false);
    const mapDeltaRef = useRef({ latitudeDelta: 0.012, longitudeDelta: 0.012 });

    // ── Geofence state ────────────────────────────────────
    const [geofence, setGeofence]         = useState<GeofenceConfig | null>(null);
    const [isEditingFence, setIsEditingFence] = useState(false);
    const [editRadius, setEditRadius]     = useState(500);
    const [isSavingFence, setIsSavingFence] = useState(false);
    const [fenceNotifyIds, setFenceNotifyIds] = useState<string[]>([]);
    const [editNotifyIds, setEditNotifyIds]   = useState<Set<string>>(new Set());
    const geofenceRef  = useRef<GeofenceConfig | null>(null);
    const breachedRef  = useRef(false);

    // Keep ref in sync with state for use inside location callback
    useEffect(() => { geofenceRef.current = geofence; }, [geofence]);

    const reverseGeocode = useCallback(async (lat: number, lng: number) => {
        try {
            const res = await fetch(
                `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${Config.GOOGLE_MAPS_API_KEY}`
            );
            const data = await res.json();
            if (data.status === 'OK' && data.results?.length) {
                setLocationLabel(data.results[0].formatted_address.split(',').slice(0, 3).join(',').trim());
            } else {
                console.warn('[Location] reverseGeocode non-OK status:', data.status, data.error_message);
            }
        } catch (e) {
            console.warn('[Location] reverseGeocode failed:', e);
        }
    }, []);

    const reverseGeocodeMember = useCallback(async (userId: string, lat: number, lng: number) => {
        try {
            const res = await fetch(
                `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${Config.GOOGLE_MAPS_API_KEY}`
            );
            const data = await res.json();
            if (data.status === 'OK' && data.results?.length) {
                const label = data.results[0].formatted_address.split(',').slice(0, 3).join(',').trim();
                setMemberAddress(prev => ({ ...prev, [userId]: label }));
            } else {
                console.warn('[Location] reverseGeocodeMember non-OK status:', data.status, data.error_message);
            }
        } catch (e) {
            console.warn('[Location] reverseGeocodeMember failed:', e);
        }
    }, []);

    // Skip a reverse-geocode call unless enough time has passed AND the
    // point has moved meaningfully since the last one — the GPS watcher
    // fires far more often than an address needs refreshing.
    const lastGeocodeRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
    const maybeReverseGeocode = useCallback((lat: number, lng: number) => {
        const last = lastGeocodeRef.current;
        const now = Date.now();
        if (last) {
            const elapsed = now - last.at;
            const moved = haversineDistance(lat, lng, last.lat, last.lng);
            if (elapsed < REVERSE_GEOCODE_MIN_INTERVAL_MS && moved < REVERSE_GEOCODE_MIN_DISTANCE_M) return;
        }
        lastGeocodeRef.current = { lat, lng, at: now };
        reverseGeocode(lat, lng);
    }, [reverseGeocode]);

    // Same idea per-member, keyed by user id, so re-tapping a member you've
    // already resolved doesn't re-hit the API unless they've actually moved.
    const memberGeocodeRef = useRef<Record<string, { lat: number; lng: number }>>({});
    const maybeReverseGeocodeMember = useCallback((userId: string, lat: number, lng: number) => {
        const last = memberGeocodeRef.current[userId];
        if (last && haversineDistance(lat, lng, last.lat, last.lng) < REVERSE_GEOCODE_MIN_DISTANCE_M) return;
        memberGeocodeRef.current[userId] = { lat, lng };
        reverseGeocodeMember(userId, lat, lng);
    }, [reverseGeocodeMember]);

    // ── Initial GPS fix ───────────────────────────────────
    // Authorization (incl. "Always" on iOS + background permission on Android)
    // is requested centrally by locationService's shared watcher — see useLocation below.
    useEffect(() => {
        Geolocation.getCurrentPosition(
            pos => {
                setUserLocation({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
                setAccuracyMeters(Math.round(pos.coords.accuracy));
                setLocationError(null);
                maybeReverseGeocode(pos.coords.latitude, pos.coords.longitude);
            },
            () => setLocationError('Enable location in Settings'),
            { enableHighAccuracy: true, timeout: 10000 },
        );
    }, [maybeReverseGeocode]);

    // ── Ensure "Always Allow" location is granted ──────────
    // Without it, live tracking silently stalls once the app is backgrounded.
    // Re-checked every time this screen gains focus (so it prompts again if
    // it was never granted, or got revoked) and again whenever the app
    // returns to the foreground while this screen is active — covering the
    // Settings round-trip after tapping "Open Settings" below.
    useFocusEffect(
        useCallback(() => {
            let cancelled = false;
            let alertShowing = false;

            const check = () => {
                if (alertShowing) return;
                isAlwaysAllowLocation().then(isAlways => {
                    if (cancelled || isAlways || alertShowing) return;
                    alertShowing = true;
                    Alert.alert(
                        'Turn On "Always Allow" Location',
                        'For accurate, live location sharing with your circle, set this app\'s location access to "Always Allow" in Settings.',
                        [
                            { text: 'Not Now', style: 'cancel', onPress: () => { alertShowing = false; } },
                            { text: 'Open Settings', onPress: () => { alertShowing = false; openAppSettings(); } },
                        ],
                    );
                });
            };

            // Delayed on initial focus so it doesn't collide with the OS's own
            // permission dialog on first run.
            const timer = setTimeout(check, 3000);
            const appStateSub = AppState.addEventListener('change', nextState => {
                if (nextState === 'active') check();
            });

            return () => {
                cancelled = true;
                clearTimeout(timer);
                appStateSub.remove();
            };
        }, []),
    );

    // ── Fetch circle members, refreshed periodically so pins keep moving ──
    // Focus-scoped (like Find My refreshing the instant you open it): fetches
    // immediately whenever this screen gains focus and polls while it's the
    // active screen, instead of only fetching once on first mount. Also
    // re-fetches when the app returns from the background, since the poll
    // timer is suspended while backgrounded and would otherwise leave pins
    // stale until the next manual navigation.
    const orgId = activeMembership?.org_id;

    // Lifted out of the effect so the error-state "Retry" button below can
    // trigger the exact same fetch on demand.
    const fetchMembers = useCallback(() => {
        if (!orgId) return;
        getCircleMembers(orgId).then(ms => {
            setMembers(ms);
            setMembersError(false);
        }).catch(e => {
            console.warn('[Location] getCircleMembers failed', e);
            setMembersError(true);
        });
    }, [orgId]);

    useFocusEffect(
        useCallback(() => {
            fetchMembers();
            const intervalId = setInterval(fetchMembers, MEMBER_REFRESH_INTERVAL_MS);
            const appStateSub = AppState.addEventListener('change', nextState => {
                if (nextState === 'active') fetchMembers();
            });
            return () => {
                clearInterval(intervalId);
                appStateSub.remove();
            };
        }, [fetchMembers]),
    );


    // ── Load geofence from monitoring profile ─────────────
    useEffect(() => {
        if (!SAFE_ZONE_ENABLED) return;
        if (!orgId) return;
        getMyMonitoringProfile(orgId)
            .then(profile => {
                // Prefer the new flat field added in v042; fall back to nested shape
                if (profile.geo_fence) {
                    const ids: string[] = (profile.geo_fence as any).notify_user_ids ?? [];
                    setFenceNotifyIds(ids);
                    setGeofence({
                        name: 'Home',
                        lat: profile.geo_fence.lat,
                        lng: profile.geo_fence.lng,
                        radius_m: profile.geo_fence.radius_m,
                        alert_on: 'exit',
                    });
                    return;
                }
                const fences = profile.thresholds?.compound_sensors?.geofences;
                if (fences?.length) {
                    setFenceNotifyIds((fences[0] as any).notify_user_ids ?? []);
                    setGeofence(fences[0]);
                }
            })
            .catch(e => console.warn('[Location] getMyMonitoringProfile failed', e));
    }, [orgId]);

    // ── Live location updates + breach detection ──────────
    useLocation(c => {
        setUserLocation({ latitude: c.latitude, longitude: c.longitude });
        setAccuracyMeters(Math.round(c.accuracy));
        setLocationError(null);
        maybeReverseGeocode(c.latitude, c.longitude);

        // Location is reported to the backend app-wide (see App.tsx) so it
        // keeps flowing regardless of which screen is open — this callback
        // only needs to handle what's specific to this screen (below).

        // Keep the camera glued to your own live position so it doesn't feel
        // stuck — unless you're looking at a member or panned away yourself.
        if (isFollowingMeRef.current && !focusedMemberId) {
            mapRef.current?.animateToRegion(
                { latitude: c.latitude, longitude: c.longitude, ...mapDeltaRef.current },
                500,
            );
        }

        const fence = SAFE_ZONE_ENABLED ? geofenceRef.current : null;
        if (fence) {
            const dist = haversineDistance(c.latitude, c.longitude, fence.lat, fence.lng);
            const outside = dist > fence.radius_m;
            if (outside && !breachedRef.current) {
                breachedRef.current = true;
                showGeofenceBreachNotification(fence.name);
            } else if (!outside && breachedRef.current) {
                breachedRef.current = false;
            }
        }
    });

    // ── Fit all points into view on first load ────────────
    // Debounced so members/geofence that arrive shortly after userLocation
    // are included in the same fit call.
    useEffect(() => {
        if (!userLocation || hasFittedRef.current) return;

        const coords: { latitude: number; longitude: number }[] = [userLocation];
        members.forEach(m => {
            if (m.last_location && m.last_location.lat && m.last_location.lng) {
                coords.push({ latitude: m.last_location.lat, longitude: m.last_location.lng });
            }
        });
        if (geofence) {
            coords.push({ latitude: geofence.lat, longitude: geofence.lng });
        }

        if (fitTimerRef.current) clearTimeout(fitTimerRef.current);
        fitTimerRef.current = setTimeout(() => {
            hasFittedRef.current = true;
            isFollowingMeRef.current = true;
            if (coords.length === 1) {
                mapRef.current?.animateToRegion(
                    { ...coords[0], latitudeDelta: 0.012, longitudeDelta: 0.012 },
                    600,
                );
            } else {
                mapRef.current?.fitToCoordinates(coords, {
                    edgePadding: { top: 80, right: 60, bottom: 320, left: 60 },
                    animated: true,
                });
            }
        }, 500);

        return () => {
            if (fitTimerRef.current) clearTimeout(fitTimerRef.current);
        };
    }, [userLocation, members, geofence]);

    // ── Geofence actions ──────────────────────────────────
    const handleEditFence = useCallback(() => {
        const radius = geofence?.radius_m ?? 500;
        setEditRadius(radius);
        // Default to all members if no saved selection
        setEditNotifyIds(new Set(fenceNotifyIds.length > 0 ? fenceNotifyIds : members.map(m => m.user_id)));
        setIsEditingFence(true);
        Vibration.vibrate(20);
        if (userLocation) {
            const delta = Math.max((radius / 111000) * 3.5, 0.005);
            mapRef.current?.animateToRegion(
                { ...userLocation, latitudeDelta: delta, longitudeDelta: delta },
                600,
            );
        }
    }, [geofence, userLocation]);

    const handleRadiusSelect = useCallback((r: number) => {
        setEditRadius(r);
        Vibration.vibrate(15);
        if (userLocation) {
            const delta = Math.max((r / 111000) * 3.5, 0.005);
            mapRef.current?.animateToRegion(
                { ...userLocation, latitudeDelta: delta, longitudeDelta: delta },
                400,
            );
        }
    }, [userLocation]);

    const handleSaveFence = useCallback(async () => {
        if (!userLocation) return;
        setIsSavingFence(true);
        const notifyIds = [...editNotifyIds];
        try {
            const newFence = {
                name: 'Home',
                lat: userLocation.latitude,
                lng: userLocation.longitude,
                radius_m: editRadius,
                alert_on: 'exit' as const,
                notify_user_ids: notifyIds,
            };
            await updateMyMonitoringProfile({
                thresholds: { compound_sensors: { geofences: [newFence] } },
            });
            setGeofence(newFence);
            setFenceNotifyIds(notifyIds);
            breachedRef.current = false;
            setIsEditingFence(false);
            Vibration.vibrate(50);
        } catch (e) {
            // non-fatal: boundary is visible on map even if save fails
            console.warn('[Location] handleSaveFence failed:', e);
        }
        finally { setIsSavingFence(false); }
    }, [userLocation, editRadius, editNotifyIds]);

    const handleRemoveFence = useCallback(async () => {
        setIsSavingFence(true);
        try {
            await updateMyMonitoringProfile({
                thresholds: { compound_sensors: { geofences: [] } },
            });
            setGeofence(null);
            breachedRef.current = false;
            setIsEditingFence(false);
        } catch (e) {
            console.warn('[Location] handleRemoveFence failed:', e);
        }
        finally { setIsSavingFence(false); }
    }, []);

    const focusMember = useCallback((m: CircleMember) => {
        if (!m.last_location?.lat || !m.last_location?.lng) return;

        // Tapping the already-focused member switches back to your own location
        if (focusedMemberId === m.user_id) {
            setFocusedMemberId(null);
            isFollowingMeRef.current = true;
            if (userLocation) {
                mapRef.current?.animateToRegion(
                    { ...userLocation, latitudeDelta: 0.012, longitudeDelta: 0.012 },
                    500,
                );
            }
            return;
        }

        isFollowingMeRef.current = false;
        setFocusedMemberId(m.user_id);
        maybeReverseGeocodeMember(m.user_id, m.last_location.lat, m.last_location.lng);
        mapRef.current?.animateToRegion(
            {
                latitude: m.last_location.lat,
                longitude: m.last_location.lng,
                latitudeDelta: 0.008,
                longitudeDelta: 0.008,
            },
            500,
        );
    }, [focusedMemberId, userLocation, maybeReverseGeocodeMember]);

    // ── Map / nav actions ─────────────────────────────────
    const handleRecenter = useCallback(() => {
        if (!userLocation) return;
        Vibration.vibrate(30);
        setFocusedMemberId(null);
        isFollowingMeRef.current = true;
        mapRef.current?.animateToRegion(
            { ...userLocation, latitudeDelta: 0.01, longitudeDelta: 0.01 },
            600,
        );
    }, [userLocation]);

    const openInMaps = useCallback(async (
        target?: { latitude: number; longitude: number; label?: string | null },
    ) => {
        const t = target ?? (userLocation ? { ...userLocation, label: locationLabel } : null);
        if (!t) return;
        const { latitude, longitude, label } = t;
        const coordsPair = `${latitude},${longitude}`;
        // "lat,lng(Label)" drops a pin at the exact coordinates but shows the
        // resolved address as its title, instead of a bare coordinate pin.
        const encodedLabel = label ? encodeURIComponent(label) : null;
        const query = encodedLabel ? `${coordsPair}(${encodedLabel})` : coordsPair;

        const googleUrl = Platform.select({
            ios:     `comgooglemaps://?q=${query}&zoom=17`,
            android: `geo:${coordsPair}?q=${query}`,
        })!;
        const appleUrl = `maps://?ll=${coordsPair}&q=${encodedLabel ?? coordsPair}`;
        const webUrl   = `https://maps.google.com/maps?q=${query}`;
        try {
            if (await Linking.canOpenURL(googleUrl)) { await Linking.openURL(googleUrl); return; }
            if (Platform.OS === 'ios') { await Linking.openURL(appleUrl); return; }
            await Linking.openURL(webUrl);
        } catch {
            await Linking.openURL(webUrl);
        }
    }, [userLocation, locationLabel]);

    const cycleMapMode = useCallback(() => {
        setMapMode(prev => MAP_MODES[(MAP_MODES.indexOf(prev) + 1) % MAP_MODES.length]);
        Vibration.vibrate(20);
    }, []);

    const headerBottom = insets.top + 66;
    const gpsOk        = !!userLocation;
    const gpsColor     = gpsOk ? T.green : '#ef4444';

    const focusedMemberIndex = useMemo(
        () => members.findIndex(m => m.user_id === focusedMemberId),
        [members, focusedMemberId],
    );
    const focusedMember = focusedMemberIndex >= 0 ? members[focusedMemberIndex] : null;
    const focusedColor = focusedMemberIndex >= 0 ? AVATAR_COLORS[focusedMemberIndex % AVATAR_COLORS.length] : T.green;
    const focusedPhotoUri = focusedMember ? profileImageUri(focusedMember.profile_picture) : null;
    const focusedInitials = focusedMember
        ? focusedMember.name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2)
        : '';
    const focusedAgeMinutes = focusedMember ? getLocationAgeMinutes(focusedMember) : null;
    const focusedIsFresh  = focusedAgeMinutes !== null && focusedAgeMinutes < FRESH_LOCATION_MINUTES;
    const focusedIsRecent = focusedAgeMinutes !== null && focusedAgeMinutes >= FRESH_LOCATION_MINUTES && focusedAgeMinutes < STALE_LOCATION_MINUTES;
    const focusedAgeColor = focusedIsFresh ? T.green : focusedIsRecent ? T.amber : T.textSec;

    // Whether the user is outside the geofence right now
    const isOutsideFence = useMemo(() => {
        if (!geofence || !userLocation) return false;
        return haversineDistance(
            userLocation.latitude, userLocation.longitude,
            geofence.lat, geofence.lng,
        ) > geofence.radius_m;
    }, [geofence, userLocation]);

    return (
        <View style={styles.container}>
            <StatusBar
                barStyle={isDark ? 'light-content' : 'dark-content'}
                translucent
                backgroundColor="transparent"
            />

            {/* ── Full-screen map ── */}
            <MapView
                ref={mapRef}
                style={StyleSheet.absoluteFillObject}
                provider={PROVIDER_GOOGLE}
                customMapStyle={isDark && mapMode === 'standard' ? DARK_MAP_STYLE : undefined}
                mapType={mapMode === 'standard' ? 'standard' : mapMode}
                initialRegion={
                    userLocation
                        ? { ...userLocation, latitudeDelta: 0.012, longitudeDelta: 0.012 }
                        : { latitude: 37.7749, longitude: -122.4194, latitudeDelta: 0.05, longitudeDelta: 0.05 }
                }
                showsUserLocation={false}
                showsMyLocationButton={false}
                showsCompass={false}
                showsScale={false}
                showsTraffic={false}
                rotateEnabled={false}
                pitchEnabled={false}
                onPanDrag={() => { isFollowingMeRef.current = false; }}
                onRegionChangeComplete={(region) => {
                    mapDeltaRef.current = {
                        latitudeDelta: region.latitudeDelta,
                        longitudeDelta: region.longitudeDelta,
                    };
                }}
            >
                {/* ── Geofence circle (saved boundary) ── */}
                {SAFE_ZONE_ENABLED && geofence && !isEditingFence && (
                    <Circle
                        center={{ latitude: geofence.lat, longitude: geofence.lng }}
                        radius={geofence.radius_m}
                        fillColor={isOutsideFence
                            ? 'rgba(239,68,68,0.08)'
                            : 'rgba(59,130,246,0.08)'}
                        strokeColor={isOutsideFence
                            ? 'rgba(239,68,68,0.55)'
                            : 'rgba(59,130,246,0.50)'}
                        strokeWidth={2}
                    />
                )}

                {/* ── Geofence edit preview circle ── */}
                {SAFE_ZONE_ENABLED && isEditingFence && userLocation && (
                    <Circle
                        center={userLocation}
                        radius={editRadius}
                        fillColor="rgba(59,130,246,0.12)"
                        strokeColor="rgba(59,130,246,0.70)"
                        strokeWidth={2.5}
                    />
                )}

                {userLocation && (
                    <>
                        {/* GPS accuracy halo */}
                        {accuracyMeters != null && accuracyMeters < 500 && (
                            <Circle
                                center={userLocation}
                                radius={accuracyMeters}
                                fillColor="rgba(34,197,94,0.07)"
                                strokeColor="rgba(34,197,94,0.22)"
                                strokeWidth={1}
                            />
                        )}
                        {/* Clean concentric-ring location pin */}
                        <Marker
                            coordinate={userLocation}
                            anchor={{ x: 0.5, y: 0.5 }}
                            zIndex={10}
                            tracksViewChanges={false}
                        >
                            <View style={styles.markerWrap}>
                                <View style={styles.markerRing} />
                                <View style={styles.markerDot} />
                            </View>
                        </Marker>
                    </>
                )}

                {members.map((m, i) => {
                    if (!m.last_location?.lat || !m.last_location?.lng) return null;

                    const age = getLocationAgeMinutes(m);
                    const isFresh = age !== null && age < FRESH_LOCATION_MINUTES;
                    const markerColor = isFresh
                        ? AVATAR_COLORS[i % AVATAR_COLORS.length]
                        : '#9CA3AF';
                    const initials = m.name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2);
                    const photoUri = profileImageUri(m.profile_picture);
                    return (
                        <Marker
                            key={m.user_id}
                            coordinate={{ latitude: m.last_location.lat, longitude: m.last_location.lng }}
                            title={m.name}
                            description={m.relation ?? m.member_type}
                            zIndex={i + 1}
                            tracksViewChanges={!!photoUri}
                        >
                            <View style={[
                                styles.memberMarker,
                                { backgroundColor: markerColor, opacity: isFresh ? 1 : 0.55 },
                            ]}>
                                {photoUri
                                    ? <Image
                                        source={{ uri: photoUri }}
                                        style={styles.memberMarkerPhoto}
                                        onError={(e) => console.warn(
                                            `[Location] Marker avatar failed to load for ${m.name}:`,
                                            e.nativeEvent.error,
                                        )}
                                    />
                                    : <Text style={styles.memberMarkerText}>{initials}</Text>}
                            </View>
                        </Marker>
                    );
                })}
            </MapView>

            {/* ── Header overlay ── */}
            <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
                <TouchableOpacity
                    style={styles.headerBtn}
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                >
                    <Icon name="arrow-back-ios" size={20} color={T.text} />
                </TouchableOpacity>
                <Text style={[styles.headerTitle, { color: T.text }]}>
                    {isEditingFence ? 'Set Safe Zone' : 'Location'}
                </Text>
                <TouchableOpacity style={styles.headerBtn} onPress={cycleMapMode}>
                    <Icon name={MAP_MODE_ICON[mapMode]} size={20} color={T.icon} />
                </TouchableOpacity>
            </View>

            {/* ── GPS status pill (left) ── */}
            <View style={[styles.gpsPill, { top: headerBottom + 8, borderColor: `${gpsColor}40` }]}>
                <View style={[styles.gpsDot, { backgroundColor: gpsColor }]} />
                <Text style={[styles.gpsPillText, { color: gpsColor }]}>
                    {gpsOk
                        ? (accuracyMeters ? `GPS ±${Math.round(accuracyMeters * 3.28084)} ft` : 'GPS active')
                        : (locationError ?? 'Acquiring GPS…')}
                </Text>
            </View>

            {/* ── Recenter button (right) ── */}
            <TouchableOpacity
                style={[styles.recenterBtn, { top: headerBottom + 8 }]}
                onPress={handleRecenter}
            >
                <Icon name="my-location" size={20} color={gpsOk ? T.green : T.textSec} />
            </TouchableOpacity>

            {/* ── Bottom panel (edit mode) ── */}
            {SAFE_ZONE_ENABLED && isEditingFence ? (
                <View style={[styles.panel, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
                    <Text style={[styles.editTitle, { color: T.text }]}>Choose boundary size</Text>
                    <Text style={[styles.editSub, { color: T.textSec }]}>
                        Circle is centered on your current location
                    </Text>

                    <View style={styles.radiusRow}>
                        {RADIUS_PRESETS.map(r => (
                            <TouchableOpacity
                                key={r}
                                style={[
                                    styles.radiusChip,
                                    { borderColor: editRadius === r ? T.blue : T.border },
                                    editRadius === r && { backgroundColor: `${T.blue}18` },
                                ]}
                                onPress={() => handleRadiusSelect(r)}
                            >
                                <Text style={[
                                    styles.radiusChipText,
                                    { color: editRadius === r ? T.blue : T.textSec },
                                ]}>
                                    {formatRadius(r)}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    {/* Notify section */}
                    {members.length > 0 && (
                        <>
                            <Text style={[styles.notifyLabel, { color: T.textSec }]}>Notify when crossed</Text>
                            <View style={[styles.radiusRow, { marginBottom: 20 }]}>
                                {members.map((m, i) => {
                                    const selected  = editNotifyIds.has(m.user_id);
                                    const color     = AVATAR_COLORS[i % AVATAR_COLORS.length];
                                    const initials  = m.name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2);
                                    const firstName = m.name.split(' ')[0];
                                    return (
                                        <TouchableOpacity
                                            key={m.user_id}
                                            style={[
                                                styles.notifyChip,
                                                { borderColor: selected ? color : T.border },
                                                selected && { backgroundColor: color + '18' },
                                            ]}
                                            onPress={() => {
                                                setEditNotifyIds(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(m.user_id)) next.delete(m.user_id);
                                                    else next.add(m.user_id);
                                                    return next;
                                                });
                                                Vibration.vibrate(10);
                                            }}
                                        >
                                            <View style={[styles.notifyAvatar, { backgroundColor: selected ? color : T.border + '80' }]}>
                                                <Text style={styles.notifyAvatarTxt}>{initials}</Text>
                                            </View>
                                            <Text style={[styles.notifyChipName, { color: selected ? T.text : T.textSec }]}>
                                                {firstName}
                                            </Text>
                                            {selected && <Icon name="check" size={11} color={color} />}
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </>
                    )}

                    <View style={styles.editBtnRow}>
                        {geofence && (
                            <TouchableOpacity
                                style={[styles.removeBtn, { borderColor: T.red }]}
                                onPress={handleRemoveFence}
                                disabled={isSavingFence}
                            >
                                <Icon name="delete-outline" size={16} color={T.red} />
                            </TouchableOpacity>
                        )}
                        <TouchableOpacity
                            style={[styles.cancelBtn, { borderColor: T.border, flex: 1 }]}
                            onPress={() => setIsEditingFence(false)}
                        >
                            <Text style={[styles.cancelBtnText, { color: T.textSec }]}>Cancel</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[
                                styles.saveBtn,
                                { backgroundColor: T.blue, flex: 2, opacity: (isSavingFence || !gpsOk) ? 0.5 : 1 },
                            ]}
                            onPress={handleSaveFence}
                            disabled={isSavingFence || !gpsOk}
                        >
                            <Icon name="check" size={16} color="#fff" />
                            <Text style={styles.saveBtnText}>
                                {isSavingFence ? 'Saving…' : 'Save'}
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>
            ) : (
                /* ── Bottom panel (normal mode) ── */
                <View style={[styles.panel, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>

                    {/* People selector */}
                    {members.length > 0 && (
                        <>
                            <Text style={[styles.sectionLabel, { color: T.textSec }]}>People</Text>
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                contentContainerStyle={styles.peopleRow}
                                style={styles.peopleScroll}
                            >
                                {members.map((m, i) => {
                                    const isFocused = focusedMemberId === m.user_id;
                                    const color     = AVATAR_COLORS[i % AVATAR_COLORS.length];
                                    const initials  = m.name.trim().split(/\s+/).map(w => w[0]).join('').toUpperCase().slice(0, 2);
                                    const firstName = m.name.split(' ')[0];
                                    const age       = getLocationAgeMinutes(m);
                                    const hasLoc    = !!m.last_location?.lat;
                                    const isFresh   = hasLoc && age !== null && age < FRESH_LOCATION_MINUTES;
                                    const isRecent  = hasLoc && age !== null && age >= FRESH_LOCATION_MINUTES && age < STALE_LOCATION_MINUTES;
                                    const dotColor  = !hasLoc
                                        ? 'transparent'
                                        : isFresh  ? T.green
                                        : isRecent ? T.amber
                                        : 'transparent';
                                    const photoUri = profileImageUri(m.profile_picture);
                                    return (
                                        <TouchableOpacity
                                            key={m.user_id}
                                            style={[
                                                styles.personChip,
                                                { borderColor: isFocused ? color : T.border },
                                                isFocused && { backgroundColor: color + '12' },
                                            ]}
                                            onPress={() => focusMember(m)}
                                        >
                                            <View style={[
                                                styles.personAvatar,
                                                { backgroundColor: isFocused ? color : T.border },
                                            ]}>
                                                {photoUri
                                                    ? <Image
                                                        source={{ uri: photoUri }}
                                                        style={styles.personAvatarPhoto}
                                                        onError={(e) => console.warn(
                                                            `[Location] Chip avatar failed to load for ${m.name}:`,
                                                            e.nativeEvent.error,
                                                        )}
                                                    />
                                                    : <Text style={styles.personAvatarTxt}>{initials}</Text>}
                                            </View>
                                            <Text style={[styles.personChipName, { color: isFocused ? T.text : T.textSec }]}>
                                                {firstName}
                                            </Text>
                                            {dotColor !== 'transparent' && (
                                                <View style={[styles.personConfDot, { backgroundColor: dotColor }]} />
                                            )}
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                            <View style={[styles.divider, { backgroundColor: T.border }]} />
                        </>
                    )}

                    {/* Couldn't load circle — shown only when we have nothing cached to fall back on */}
                    {members.length === 0 && membersError && (
                        <>
                            <View style={styles.membersErrorRow}>
                                <Icon name="cloud-off" size={16} color={T.textSec} />
                                <Text style={[styles.membersErrorText, { color: T.textSec }]}>
                                    Couldn't load your circle
                                </Text>
                                <TouchableOpacity style={styles.membersRetryBtn} onPress={fetchMembers}>
                                    <Text style={[styles.membersRetryText, { color: T.blue }]}>Retry</Text>
                                </TouchableOpacity>
                            </View>
                            <View style={[styles.divider, { backgroundColor: T.border }]} />
                        </>
                    )}

                    {/* Address row — shows the focused member's location when one is selected */}
                    <View style={styles.panelRow}>
                        <View style={[
                            styles.panelIconWrap,
                            { backgroundColor: focusedMember ? `${focusedColor}18` : `${T.green}18` },
                        ]}>
                            {focusedMember
                                ? (focusedPhotoUri
                                    ? <Image source={{ uri: focusedPhotoUri }} style={styles.panelIconPhoto} />
                                    : <Text style={[styles.panelIconInitials, { color: focusedColor }]}>{focusedInitials}</Text>)
                                : <Icon name="place" size={18} color={T.green} />}
                        </View>
                        <View style={styles.panelRowBody}>
                            <Text style={[styles.panelRowTitle, { color: T.text }]} numberOfLines={1}>
                                {focusedMember ? `${focusedMember.name.split(' ')[0]}'s Current Location` : 'My Current Location'}
                            </Text>
                            <Text style={[styles.panelRowSub, { color: T.textSec }]} numberOfLines={1}>
                                {focusedMember
                                    ? (memberAddress[focusedMember.user_id] ?? 'Resolving address…')
                                    : (gpsOk ? (locationLabel ?? 'Resolving address…') : 'Acquiring location…')}
                            </Text>
                            {focusedMember && (
                                <Text style={[styles.panelRowUpdated, { color: focusedAgeColor }]} numberOfLines={1}>
                                    Updated {formatLocationAge(focusedAgeMinutes)}
                                </Text>
                            )}
                        </View>
                        <TouchableOpacity
                            style={[
                                styles.openBtn,
                                { borderColor: T.border, opacity: (focusedMember ? !!focusedMember.last_location : gpsOk) ? 1 : 0.4 },
                            ]}
                            onPress={() => openInMaps(
                                focusedMember?.last_location
                                    ? {
                                        latitude: focusedMember.last_location.lat,
                                        longitude: focusedMember.last_location.lng,
                                        label: memberAddress[focusedMember.user_id],
                                    }
                                    : undefined
                            )}
                            disabled={focusedMember ? !focusedMember.last_location : !gpsOk}
                        >
                            <Icon name="navigation" size={14} color={T.blue} />
                            <Text style={[styles.openBtnText, { color: T.blue }]}>Open</Text>
                        </TouchableOpacity>
                    </View>

                    {SAFE_ZONE_ENABLED && (
                        <>
                            <View style={[styles.divider, { backgroundColor: T.border }]} />

                            {/* Safe zone row */}
                            <View style={styles.panelRow}>
                                <View style={[
                                    styles.panelIconWrap,
                                    { backgroundColor: isOutsideFence ? `${T.red}18` : `${T.blue}18` },
                                ]}>
                                    <Icon
                                        name="security"
                                        size={18}
                                        color={isOutsideFence ? T.red : T.blue}
                                    />
                                </View>
                                <View style={styles.panelRowBody}>
                                    <Text style={[styles.panelRowTitle, { color: T.text }]}>Safe Zone</Text>
                                    <Text
                                        style={[
                                            styles.panelRowSub,
                                            { color: isOutsideFence ? T.red : T.textSec },
                                        ]}
                                        numberOfLines={1}
                                    >
                                        {geofence
                                            ? (() => {
                                                const base = isOutsideFence
                                                    ? `Outside boundary · ${formatRadius(geofence.radius_m)} radius`
                                                    : `${geofence.name} · ${formatRadius(geofence.radius_m)} radius`;
                                                const n = fenceNotifyIds.length;
                                                return n > 0 ? `${base} · ${n} notified` : base;
                                            })()
                                            : 'Tap to set a boundary'}
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    style={[styles.openBtn, { borderColor: T.border }]}
                                    onPress={handleEditFence}
                                >
                                    <Icon name={geofence ? 'edit' : 'add'} size={14} color={T.blue} />
                                    <Text style={[styles.openBtnText, { color: T.blue }]}>
                                        {geofence ? 'Edit' : 'Set'}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </>
                    )}
                </View>
            )}
        </View>
    );
}

// ── Styles ─────────────────────────────────────────────────
function makeStyles(T: Palette, isDark: boolean) {
    const glassBase = isDark ? 'rgba(10,15,26,' : 'rgba(248,250,252,';

    return StyleSheet.create({
        container: { flex: 1 },

        // Header
        header: {
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 16,
            paddingBottom: 14,
            backgroundColor: `${glassBase}0.92)`,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: T.border,
            zIndex: 10,
        },
        headerBtn: {
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: 'center',
            justifyContent: 'center',
        },
        headerTitle: {
            fontSize: 17,
            fontWeight: '700',
        },

        // GPS pill
        gpsPill: {
            position: 'absolute',
            left: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: T.controlBg,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 20,
            borderWidth: 1,
            zIndex: 10,
        },
        gpsDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
        },
        gpsPillText: {
            fontSize: 11,
            fontWeight: '700',
            letterSpacing: 0.3,
        },

        // Recenter
        recenterBtn: {
            position: 'absolute',
            right: 14,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: T.controlBg,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: T.controlBorder,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 2 },
            shadowOpacity: isDark ? 0.4 : 0.12,
            shadowRadius: 4,
            elevation: 4,
            zIndex: 10,
        },

        // Map marker
        markerWrap: {
            width: 40,
            height: 40,
            alignItems: 'center',
            justifyContent: 'center',
        },
        markerRing: {
            position: 'absolute',
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: 'rgba(34,197,94,0.18)',
            borderWidth: 1.5,
            borderColor: 'rgba(34,197,94,0.45)',
        },
        markerDot: {
            width: 16,
            height: 16,
            borderRadius: 10,
            backgroundColor: '#22C55E',
            borderWidth: 2.5,
            borderColor: '#ffffff',
        },

        // Bottom panel
        panel: {
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: T.panelBg,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: T.border,
            paddingTop: 20,
            paddingHorizontal: 18,
            zIndex: 10,
        },
        sectionLabel: {
            fontSize: 11,
            fontWeight: '700',
            textTransform: 'uppercase',
            letterSpacing: 0.8,
            marginBottom: 10,
        },

        // Members fetch error / retry
        membersErrorRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            marginBottom: 14,
        },
        membersErrorText: {
            flex: 1,
            fontSize: 13,
            fontWeight: '600',
        },
        membersRetryBtn: {
            paddingHorizontal: 10,
            paddingVertical: 6,
        },
        membersRetryText: {
            fontSize: 13,
            fontWeight: '700',
        },

        // People selector
        peopleScroll: {
            marginBottom: 14,
        },
        peopleRow: {
            flexDirection: 'row',
            gap: 8,
            paddingRight: 4,
        },
        personChip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 20,
            borderWidth: 1.5,
        },
        personAvatar: {
            width: 20,
            height: 20,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
        },
        personAvatarPhoto: {
            width: 20,
            height: 20,
            borderRadius: 10,
        },
        personAvatarTxt: {
            color: '#fff',
            fontSize: 9,
            fontWeight: '800',
        },
        personChipName: {
            fontSize: 13,
            fontWeight: '600',
        },
        personConfDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
        },

        panelRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            marginBottom: 16,
        },
        panelIconWrap: {
            width: 38,
            height: 38,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
        },
        panelIconPhoto: {
            width: 38,
            height: 38,
        },
        panelIconInitials: {
            fontSize: 14,
            fontWeight: '800',
        },
        panelRowBody: { flex: 1 },
        panelRowTitle: {
            fontSize: 14,
            fontWeight: '700',
            marginBottom: 3,
        },
        panelRowSub: {
            fontSize: 12,
        },
        panelRowUpdated: {
            fontSize: 11,
            fontWeight: '700',
            marginTop: 3,
        },
        openBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            borderWidth: 1,
        },
        openBtnText: {
            fontSize: 12,
            fontWeight: '700',
        },

        divider: {
            height: StyleSheet.hairlineWidth,
            marginBottom: 14,
        },

        // Member markers
        memberMarker: {
            width: 30,
            height: 30,
            borderRadius: 15,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 2,
            borderColor: '#ffffff',
            overflow: 'hidden',
        },
        memberMarkerPhoto: {
            width: 30,
            height: 30,
            borderRadius: 15,
        },
        memberMarkerText: {
            color: '#ffffff',
            fontSize: 10,
            fontWeight: '800',
        },

        // Edit geofence panel
        editTitle: {
            fontSize: 16,
            fontWeight: '700',
            marginBottom: 4,
        },
        editSub: {
            fontSize: 13,
            marginBottom: 16,
        },
        radiusRow: {
            flexDirection: 'row',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 20,
        },
        radiusChip: {
            paddingHorizontal: 14,
            paddingVertical: 9,
            borderRadius: 20,
            borderWidth: 1.5,
        },
        radiusChipText: {
            fontSize: 13,
            fontWeight: '600',
        },
        editBtnRow: {
            flexDirection: 'row',
            gap: 8,
            alignItems: 'center',
        },
        removeBtn: {
            width: 44,
            height: 44,
            borderRadius: 12,
            borderWidth: 1,
            alignItems: 'center',
            justifyContent: 'center',
        },
        cancelBtn: {
            paddingVertical: 12,
            borderRadius: 12,
            borderWidth: 1,
            alignItems: 'center',
            justifyContent: 'center',
        },
        cancelBtnText: {
            fontSize: 14,
            fontWeight: '600',
        },
        saveBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 12,
            borderRadius: 12,
        },
        saveBtnText: {
            color: '#ffffff',
            fontSize: 14,
            fontWeight: '700',
        },

        // Notify chips
        notifyLabel: {
            fontSize: 13,
            fontWeight: '600',
            marginBottom: 10,
            marginTop: -4,
        },
        notifyChip: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 7,
            borderRadius: 20,
            borderWidth: 1.5,
        },
        notifyAvatar: {
            width: 20,
            height: 20,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
        },
        notifyAvatarTxt: {
            color: '#fff',
            fontSize: 9,
            fontWeight: '800',
        },
        notifyChipName: {
            fontSize: 13,
            fontWeight: '600',
        },
    });
}
