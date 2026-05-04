import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Alert,
    ScrollView,
    RefreshControl,
    Animated,
    Platform,
    PermissionsAndroid,
    Dimensions,
    AppState,
    Image,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import Geolocation from '@react-native-community/geolocation';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { mapBackendIncident, type BackendIncident } from '../utils/incidentApi';
import { apiRequest, ApiError, API_BASE_URL, getAccessToken } from '../utils/apiClient';

// Derive WebSocket base: https://host/api/v1 → wss://host
const WS_BASE = API_BASE_URL
    .replace(/^http/, 'ws')
    .replace(/\/api\/v1\/?$/, '');

const PAST_STATUSES = ['resolved', 'cancelled'];

// ── Types ─────────────────────────────────────────────────

type RootStackParamList = {
    CommanderDashboard: undefined;
    Login: undefined;
    Settings: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'CommanderDashboard'>;

interface OrgUser {
    id: string;
    name?: string;
    email?: string;
    roles?: string[];
    role?: string;
    status?: string;
    profile_picture?: string | null;
    last_location?: {
        lat?: number;
        latitude?: number;
        lng?: number;
        longitude?: number;
        updated_at?: string;
    } | null;
}

interface WorkerLocation {
    user_id: string;
    name?: string;
    role?: string;
    latitude: number;
    longitude: number;
    updated_at?: string;
    status?: string;
    profileImageUri?: string | null;
    safeScore?: number | null;
    safeScoreBand?: string | null;
}

const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const PANEL_COLLAPSED = SCREEN_HEIGHT * 0.4;
const PANEL_EXPANDED  = SCREEN_HEIGHT * 0.75;

// ── Dark Map Style ─────────────────────────────────────────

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
    { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#475569' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#2d3748' }] },
    { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#6b7280' }] },
    { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#111827' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#070d18' }] },
    { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#1e3a5f' }] },
];

// ── Helpers ───────────────────────────────────────────────

/** Matches the dashboard's extractScore — handles number, string, or nested object */
function extractScore(val: any): number | null {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') { const n = parseFloat(val); return isNaN(n) ? null : n; }
    if (typeof val === 'object') return val.score ?? val.value ?? val.safety_score ?? val.current_score ?? val.override_value ?? null;
    return null;
}

/** Same thresholds as the dashboard's scoreColor */
function scoreColor(s: number): string {
    if (s >= 76) return '#10b981'; // Safe
    if (s >= 51) return '#eab308'; // Caution
    if (s >= 26) return '#f97316'; // At-risk
    return '#ef4444';              // Critical
}

function scoreLabel(s: number): string {
    if (s >= 76) return 'Safe';
    if (s >= 51) return 'Caution';
    if (s >= 26) return 'Warn';
    return 'Critical';
}

function safeBandColor(band: string | null | undefined): string {
    if (band === 'green') return '#10b981';
    if (band === 'amber') return '#f59e0b';
    if (band === 'red')   return '#ef4444';
    return '#64748b';
}

function safeBandLabel(band: string | null | undefined): string {
    if (band === 'green') return 'SAFE';
    if (band === 'amber') return 'CAUTION';
    if (band === 'red')   return 'DANGER';
    return 'UNKNOWN';
}

function getCategoryColor(type: string): string {
    const t = (type || '').toLowerCase();
    if (t === 'medical') return '#ef4444';
    if (t === 'fire')    return '#f97316';
    return '#3b82f6';
}

function getCategoryIcon(type: string): string {
    const t = (type || '').toLowerCase();
    if (t === 'medical') return 'medical-services';
    if (t === 'fire')    return 'local-fire-department';
    return 'security';
}

function timeAgo(dateStr: string): string {
    const diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
    if (diff < 60)    return `${diff}s ago`;
    if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
}

/** Mirrors the dashboard's profileImageSrc — handles base64 and data URIs */
function profileImageUri(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (raw.startsWith('data:')) return raw;
    if (raw.startsWith('/9j/'))   return `data:image/jpeg;base64,${raw}`;
    if (raw.startsWith('iVBOR')) return `data:image/png;base64,${raw}`;
    if (raw.startsWith('R0lGO')) return `data:image/gif;base64,${raw}`;
    return `data:image/jpeg;base64,${raw}`;
}

function workerStatusColor(status?: string): string {
    switch ((status || '').toUpperCase()) {
        case 'AVAILABLE': return '#10b981';
        case 'EN_ROUTE':  return '#3b82f6';
        case 'ON_SCENE':  return '#f59e0b';
        case 'OFF_DUTY':  return '#64748b';
        default:          return '#a78bfa';
    }
}

// ── Screen ─────────────────────────────────────────────────

export default function CommanderDashboardScreen({ navigation }: Props) {
    const { authState, logout } = useAuth();
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [incidents, setIncidents]           = useState<BackendIncident[]>([]);
    const [users, setUsers]                   = useState<OrgUser[]>([]);
    const [activeSessions, setActiveSessions] = useState<any[]>([]);
    const [refreshing, setRefreshing]         = useState(false);
    const [panelExpanded, setPanelExpanded]   = useState(false);
    const [wsConnected, setWsConnected]       = useState(false);

    const mapRef         = useRef<MapView>(null);
    const panelAnim      = useRef(new Animated.Value(PANEL_COLLAPSED)).current;
    const pulseAnim      = useRef(new Animated.Value(1)).current;
    const mountedRef     = useRef(true);
    const wsRef          = useRef<WebSocket | null>(null);
    const wsBackoffRef   = useRef(2000);
    const wsReconnTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);
    const fallbackTimer  = useRef<ReturnType<typeof setTimeout> | null>(null);
    const fallbackInterval = useRef<ReturnType<typeof setInterval> | null>(null);

    // ── Pulse animation ──────────────────────────────────
    useEffect(() => {
        Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.4, duration: 900, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1,   duration: 900, useNativeDriver: true }),
            ])
        ).start();
    }, [pulseAnim]);

    // ── Location permission ──────────────────────────────
    useEffect(() => {
        if (Platform.OS === 'android') {
            PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION).catch(() => {});
        } else {
            Geolocation.requestAuthorization();
        }
    }, []);

    // ── REST fetch (initial load + fallback) ─────────────
    // Fetch users once — WS keeps them up to date after that
    const fetchUsers = useCallback(async () => {
        try {
            const res = await apiRequest<any>('/users', { timeout: 30000 });
            const raw = res as any;
            const arr: OrgUser[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
            if (mountedRef.current) setUsers(arr);
        } catch { /* silent */ }
    }, []);

    // ── Stop fallback polling ────────────────────────────
    const stopFallback = useCallback(() => {
        if (fallbackTimer.current)    { clearTimeout(fallbackTimer.current);    fallbackTimer.current = null; }
        if (fallbackInterval.current) { clearInterval(fallbackInterval.current); fallbackInterval.current = null; }
    }, []);

    // Fetch live data (incidents + sessions) — used on mount and as WS fallback
    const fetchAll = useCallback(async () => {
        try {
            const [incRes, sessionsRes] = await Promise.allSettled([
                apiRequest<any>('/incidents', { timeout: 30000 }),
                apiRequest<any>('/monitoring/sessions?status=active', { timeout: 30000 }),
            ]);

            // If either call got a 403 the token is gone — stop everything immediately
            const hit403 = [incRes, sessionsRes].some(
                r => r.status === 'rejected' && r.reason instanceof ApiError && r.reason.status === 403
            );
            if (hit403) {
                stopFallback();
                return;
            }

            if (incRes.status === 'fulfilled') {
                const raw = incRes.value as any;
                const all: BackendIncident[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
                if (mountedRef.current) setIncidents(all);
            }
            if (sessionsRes.status === 'fulfilled') {
                const raw = sessionsRes.value as any;
                const arr: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
                if (mountedRef.current) setActiveSessions(arr);
            }
        } catch { /* stale data stays visible */ }
    }, [stopFallback]);

    // ── WebSocket ────────────────────────────────────────
    useEffect(() => {
        mountedRef.current = true;

        async function connectWs() {
            if (!mountedRef.current) return;
            const token = await getAccessToken();
            if (!token) return;

            const url = `${WS_BASE}/dashboard/ws?token=${token}`;
            const ws = new WebSocket(url);
            wsRef.current = ws;

            ws.onopen = () => {
                if (!mountedRef.current) return;
                wsBackoffRef.current = 2000;
                setWsConnected(true);
                stopFallback();
            };

            ws.onmessage = (event) => {
                if (!mountedRef.current) return;
                try {
                    const data = JSON.parse(event.data);
                    switch (data.type) {
                        case 'server_ping':
                            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'heartbeat' }));
                            break;
                        case 'incident.created': {
                            const inc = data.incident;
                            if (inc) {
                                setIncidents(prev => [inc, ...prev.filter(i => i.id !== inc.id)]);
                            } else {
                                fetchAll();
                            }
                            break;
                        }
                        case 'incident.updated': {
                            const incId = data.incident_id ?? data.incident?.id;
                            if (incId) {
                                const { type: _t, incident_id: _id, incident: _inc, ...patch } = data;
                                setIncidents(prev => prev.map(i =>
                                    i.id === incId ? { ...i, ...patch, ...(data.incident ?? {}) } : i
                                ));
                            }
                            break;
                        }
                        case 'session.started': {
                            const s = data.session;
                            if (s) setActiveSessions(prev => [s, ...prev.filter(x => x.id !== s.id)]);
                            else fetchAll();
                            break;
                        }
                        case 'session.score_updated': {
                            if (data.session_id && data.score != null) {
                                setActiveSessions(prev => prev.map(s =>
                                    s.id === data.session_id
                                        ? { ...s, safety_score: { score: data.score, band: data.band } }
                                        : s
                                ));
                            }
                            break;
                        }
                        case 'session.updated': {
                            if (data.session_id) {
                                setActiveSessions(prev => prev.map(s =>
                                    s.id === data.session_id
                                        ? { ...s, ...Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'type' && k !== 'session_id')) }
                                        : s
                                ));
                            }
                            break;
                        }
                        case 'session.ended':
                        case 'session.escalated':
                            if (data.session_id) setActiveSessions(prev => prev.filter(s => s.id !== data.session_id));
                            if (data.type === 'session.escalated') fetchAll();
                            break;
                        case 'user.updated': {
                            if (data.user_id) {
                                const patch = (prev: OrgUser[]) => prev.map(u =>
                                    u.id === data.user_id ? { ...u, ...(data.user ?? {}) } : u
                                );
                                setUsers(patch);
                            }
                            break;
                        }
                    }
                } catch { /* ignore malformed frames */ }
            };

            ws.onerror = () => {};

            ws.onclose = async () => {
                wsRef.current = null;
                if (!mountedRef.current) return;
                setWsConnected(false);

                const delay = Math.min(wsBackoffRef.current, 30000);
                wsBackoffRef.current = Math.min(wsBackoffRef.current * 2, 30000);
                wsReconnTimer.current = setTimeout(connectWs, delay);

                // After 30 s without WS, fall back to 5 s polling
                fallbackTimer.current = setTimeout(() => {
                    if (!mountedRef.current || wsRef.current?.readyState === WebSocket.OPEN) return;
                    fetchAll();
                    fallbackInterval.current = setInterval(() => {
                        if (wsRef.current?.readyState === WebSocket.OPEN) {
                            stopFallback();
                        } else {
                            fetchAll();
                        }
                    }, 5000);
                }, 30000);
            };

            // Heartbeat every 20 s
            const hb = setInterval(() => {
                if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'heartbeat' }));
            }, 20000);
            ws.addEventListener('close', () => clearInterval(hb));
        }

        fetchUsers();
        fetchAll();
        connectWs();

        // Reconnect when app comes back to foreground
        const appStateSub = AppState.addEventListener('change', (state) => {
            if (state !== 'active' || !mountedRef.current) return;
            const wsState = wsRef.current?.readyState;
            if (wsState === WebSocket.OPEN || wsState === WebSocket.CONNECTING) return;
            if (wsReconnTimer.current) { clearTimeout(wsReconnTimer.current); wsReconnTimer.current = null; }
            wsBackoffRef.current = 2000;
            connectWs();
        });

        return () => {
            mountedRef.current = false;
            appStateSub.remove();
            if (wsReconnTimer.current) clearTimeout(wsReconnTimer.current);
            if (wsRef.current) { wsRef.current.close(1000, 'unmount'); wsRef.current = null; }
            stopFallback();
        };
    }, [fetchUsers, fetchAll, stopFallback]); // eslint-disable-line react-hooks/exhaustive-deps

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await fetchAll();
        setRefreshing(false);
    }, [fetchAll]);

    // ── Derived data ─────────────────────────────────────
    const activeIncidents = useMemo(
        () => incidents.filter(i => !PAST_STATUSES.includes((i.status || '').toLowerCase()))
                       .sort((a, b) => (b.severity || 0) - (a.severity || 0) || new Date(b.initiated_at).getTime() - new Date(a.initiated_at).getTime()),
        [incidents]
    );

    const sessionByUserId = useMemo(() => {
        const map: Record<string, any> = {};
        activeSessions.forEach(s => { map[s.user_id] = s; });
        return map;
    }, [activeSessions]);

    const workerLocations = useMemo((): WorkerLocation[] => {
        return users
            .filter(u => {
                const loc = u.last_location;
                return loc && typeof (loc.lat ?? loc.latitude) === 'number';
            })
            .map(u => {
                const loc = u.last_location!;
                const sess = sessionByUserId[u.id];
                const rawScore = extractScore(sess?.safety_score) ?? extractScore(sess?.current_risk_score);
                // Also check incident score if no session score
                const linkedInc = incidents.find(i =>
                    i.initiated_by === u.id &&
                    !PAST_STATUSES.includes((i.status || '').toLowerCase())
                );
                const safeScore = rawScore ?? extractScore(linkedInc?.incident_safe_score);
                const safeScoreBand: string | null = rawScore != null
                    ? (safeScore! >= 76 ? 'green' : safeScore! >= 51 ? 'amber' : 'red')
                    : linkedInc?.incident_safe_score_band ?? null;

                return {
                    user_id: u.id,
                    name: u.name || u.email,
                    role: Array.isArray(u.roles) ? u.roles[0] : u.role,
                    status: u.status,
                    profileImageUri: profileImageUri(u.profile_picture),
                    latitude:  (loc.lat  ?? loc.latitude)  as number,
                    longitude: (loc.lng ?? loc.longitude) as number,
                    updated_at: loc.updated_at,
                    safeScore,
                    safeScoreBand,
                };
            });
    }, [users, sessionByUserId, incidents]);

    const highRiskCount = useMemo(
        () => activeIncidents.filter(i => extractScore(i.incident_safe_score) != null || i.incident_safe_score_band != null).length
            + workerLocations.filter(w => w.safeScore != null).length,
        [activeIncidents, workerLocations]
    );

    // ── Panel toggle ─────────────────────────────────────
    const togglePanel = useCallback(() => {
        const toValue = panelExpanded ? PANEL_COLLAPSED : PANEL_EXPANDED;
        setPanelExpanded(v => !v);
        Animated.spring(panelAnim, { toValue, useNativeDriver: false, tension: 60, friction: 12 }).start();
    }, [panelExpanded, panelAnim]);

    // ── Map helpers ──────────────────────────────────────
    const fitMap = useCallback(() => {
        if (!mapRef.current) return;
        const coords = workerLocations
            .map(w => ({ latitude: w.latitude, longitude: w.longitude }))
            .concat(activeIncidents.filter(i => i.location).map(i => ({ latitude: i.location!.lat, longitude: i.location!.lng })));
        if (coords.length === 0) return;
        mapRef.current.fitToCoordinates(coords, {
            edgePadding: { top: 80, right: 40, bottom: PANEL_COLLAPSED + 40, left: 40 },
            animated: true,
        });
    }, [workerLocations, activeIncidents]);

    const handleIncidentPress = useCallback(() => {
        Alert.alert(
            'Full Details on Desktop',
            'For complete incident management, please open the Mantle Commander app on your computer.',
            [{ text: 'Got it' }]
        );
    }, []);

    const handleSignOut = useCallback(() => {
        Alert.alert('Sign Out', 'Are you sure?', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign Out', style: 'destructive', onPress: async () => {
                await logout();
                navigation.reset({ index: 0, routes: [{ name: 'Login' }] });
            }},
        ]);
    }, [logout, navigation]);

    const profile = authState.responderProfile;

    const initialRegion = useMemo(() => {
        if (workerLocations.length > 0) {
            return { latitude: workerLocations[0].latitude, longitude: workerLocations[0].longitude, latitudeDelta: 0.05, longitudeDelta: 0.05 };
        }
        return { latitude: 37.7749, longitude: -122.4194, latitudeDelta: 0.1, longitudeDelta: 0.1 };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // ── Render ───────────────────────────────────────────
    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Map */}
            <MapView
                ref={mapRef}
                style={StyleSheet.absoluteFill}
                provider={PROVIDER_GOOGLE}
                customMapStyle={colors.isDark ? DARK_MAP_STYLE : undefined}
                initialRegion={initialRegion}
                showsCompass={false}
                showsScale={false}
                toolbarEnabled={false}
            >
                {workerLocations.map((worker) => {
                    const sc = worker.safeScore;
                    const borderColor = sc != null ? scoreColor(sc) : workerStatusColor(worker.status);
                    return (
                        <Marker key={worker.user_id} coordinate={{ latitude: worker.latitude, longitude: worker.longitude }} anchor={{ x: 0.5, y: 0.5 }}>
                            <View style={styles.workerMarker}>
                                <View style={[styles.workerMarkerBubble, { borderColor }]}>
                                    {worker.profileImageUri ? (
                                        <Image source={{ uri: worker.profileImageUri }} style={styles.workerMarkerPhoto} />
                                    ) : (
                                        <Icon name="person" size={14} color="#fff" />
                                    )}
                                </View>
                                {worker.name ? (
                                    <View style={styles.workerLabel}>
                                        <Text style={styles.workerLabelText} numberOfLines={1}>{worker.name}</Text>
                                    </View>
                                ) : null}
                            </View>
                        </Marker>
                    );
                })}

                {activeIncidents.filter(i => i.location).map((inc) => {
                    const color = getCategoryColor(inc.emergency_type);
                    return (
                        <Marker key={inc.id} coordinate={{ latitude: inc.location!.lat, longitude: inc.location!.lng }} anchor={{ x: 0.5, y: 0.5 }} onPress={handleIncidentPress}>
                            <View style={[styles.incidentMarker, { borderColor: color }]}>
                                <Icon name={getCategoryIcon(inc.emergency_type)} size={16} color={color} />
                            </View>
                        </Marker>
                    );
                })}
            </MapView>

            {/* Header */}
            <View style={styles.header}>
                <View style={styles.headerLeft}>
                    <View style={styles.commanderBadge}>
                        <Icon name="shield" size={18} color="#a78bfa" />
                    </View>
                    <View>
                        <Text style={styles.headerTitle}>{profile?.name || 'Commander'}</Text>
                        <View style={styles.headerSubRow}>
                            <Text style={styles.headerSub}>COMMAND VIEW</Text>
                            <View style={[styles.wsDot, { backgroundColor: wsConnected ? '#10b981' : '#ef4444' }]} />
                        </View>
                    </View>
                </View>
                <View style={styles.headerRight}>
                    <TouchableOpacity style={styles.iconBtn} onPress={fitMap}>
                        <Icon name="fit-screen" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.iconBtn} onPress={handleSignOut}>
                        <Icon name="logout" size={18} color="#ef4444" />
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => navigation.navigate('Settings' as any)}>
                        <Icon name="settings" size={22} color={colors.textSecondary} />
                    </TouchableOpacity>
                </View>
            </View>

            {/* Stats bar */}
            <View style={styles.statsBar}>
                <View style={styles.statItem}>
                    <View style={[styles.statDot, { backgroundColor: '#ef4444' }]} />
                    <Text style={styles.statValue}>{activeIncidents.length}</Text>
                    <Text style={styles.statLabel}>Active</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                    <View style={[styles.statDot, { backgroundColor: '#10b981' }]} />
                    <Text style={styles.statValue}>{workerLocations.length}</Text>
                    <Text style={styles.statLabel}>On Duty</Text>
                </View>
                <View style={styles.statDivider} />
                <View style={styles.statItem}>
                    <View style={[styles.statDot, { backgroundColor: '#a78bfa' }]} />
                    <Text style={styles.statValue}>{highRiskCount}</Text>
                    <Text style={styles.statLabel}>Safe Mode</Text>
                </View>
            </View>

            {/* Bottom panel */}
            <Animated.View style={[styles.panel, { height: panelAnim }]}>
                <TouchableOpacity style={styles.panelHandle} onPress={togglePanel} activeOpacity={0.7}>
                    <View style={styles.handleBar} />
                    <View style={styles.panelTitleRow}>
                        <Text style={styles.panelTitle}>
                            INCIDENTS {activeIncidents.length > 0 ? `(${activeIncidents.length})` : ''}
                        </Text>
                        {activeIncidents.length > 0 && (
                            <View style={styles.livePill}>
                                <View style={styles.liveDot} />
                                <Text style={styles.liveText}>LIVE</Text>
                            </View>
                        )}
                        <Icon name={panelExpanded ? 'keyboard-arrow-down' : 'keyboard-arrow-up'} size={20} color={colors.textMuted} />
                    </View>
                </TouchableOpacity>

                <ScrollView
                    style={styles.panelScroll}
                    showsVerticalScrollIndicator={false}
                    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#a78bfa" />}
                >
                    {activeIncidents.length === 0 ? (
                        <View style={styles.emptyState}>
                            <Icon name="check-circle" size={36} color="#10b981" />
                            <Text style={styles.emptyTitle}>All Clear</Text>
                            <Text style={styles.emptySubtitle}>No active incidents in your organization</Text>
                        </View>
                    ) : (
                        activeIncidents.map(inc => {
                            const mapped = mapBackendIncident(inc);
                            const catColor   = getCategoryColor(inc.emergency_type);
                            const rawScore   = extractScore(inc.incident_safe_score);
                            const band       = inc.incident_safe_score_band;
                            const bandColor  = rawScore != null ? scoreColor(rawScore) : safeBandColor(band);
                            const bandLabel  = rawScore != null ? scoreLabel(rawScore).toUpperCase() : safeBandLabel(band);

                            return (
                                <TouchableOpacity
                                    key={inc.id}
                                    style={[styles.incidentCard, { borderColor: catColor }]}
                                    onPress={handleIncidentPress}
                                    activeOpacity={0.85}
                                >
                                    <View style={styles.cardHeader}>
                                        <View style={[styles.catIcon, { backgroundColor: catColor }]}>
                                            <Icon name={getCategoryIcon(inc.emergency_type)} size={18} color="#fff" />
                                        </View>
                                        <View style={styles.cardMeta}>
                                            <Text style={[styles.cardType, { color: catColor }]}>
                                                {(inc.emergency_type || 'UNKNOWN').toUpperCase()} EMERGENCY
                                            </Text>
                                            <Text style={styles.cardNumber}>
                                                #{inc.incident_number || inc.id.slice(0, 8)}
                                            </Text>
                                        </View>
                                        {/* Safe score */}
                                        <View style={[styles.scorePill, { backgroundColor: `${bandColor}22`, borderColor: `${bandColor}55` }]}>
                                            <View style={[styles.scoreDot, { backgroundColor: bandColor }]} />
                                            {rawScore != null && (
                                                <Text style={[styles.scoreNum, { color: bandColor }]}>{Math.round(rawScore)}</Text>
                                            )}
                                            <Text style={[styles.scoreLabel, { color: bandColor }]}>{bandLabel}</Text>
                                        </View>
                                    </View>

                                    {mapped.reporterDescription ? (
                                        <Text style={styles.cardDesc} numberOfLines={2}>{mapped.reporterDescription}</Text>
                                    ) : null}

                                    <View style={styles.cardFooter}>
                                        {inc.location?.address ? (
                                            <View style={styles.locationRow}>
                                                <Icon name="place" size={12} color={colors.textMuted} />
                                                <Text style={styles.locationText} numberOfLines={1}>{inc.location.address}</Text>
                                            </View>
                                        ) : null}
                                        <View style={styles.cardFooterRight}>
                                            <Text style={styles.timeText}>{timeAgo(inc.initiated_at)}</Text>
                                            <View style={styles.desktopHint}>
                                                <Icon name="laptop" size={12} color="#a78bfa" />
                                                <Text style={styles.desktopHintText}>Desktop</Text>
                                            </View>
                                        </View>
                                    </View>
                                </TouchableOpacity>
                            );
                        })
                    )}

                    {/* Worker roster */}
                    {workerLocations.length > 0 && (
                        <>
                            <Text style={styles.sectionDivider}>PERSONNEL ON DUTY ({workerLocations.length})</Text>
                            {workerLocations.map(worker => {
                                const sc = worker.safeScore;
                                const dotColor = sc != null ? scoreColor(sc) : workerStatusColor(worker.status);
                                return (
                                    <TouchableOpacity
                                        key={worker.user_id}
                                        style={styles.workerRow}
                                        activeOpacity={0.7}
                                        onPress={() => {
                                            mapRef.current?.animateToRegion({
                                                latitude: worker.latitude,
                                                longitude: worker.longitude,
                                                latitudeDelta: 0.01,
                                                longitudeDelta: 0.01,
                                            }, 400);
                                            setPanelExpanded(false);
                                            Animated.spring(panelAnim, { toValue: PANEL_COLLAPSED, useNativeDriver: false, tension: 60, friction: 12 }).start();
                                        }}
                                    >
                                        {/* Avatar: safe score badge when available, else profile photo / icon */}
                                        {sc != null ? (
                                            <View style={[styles.workerAvatar, styles.workerScoreAvatar, { backgroundColor: `${scoreColor(sc)}18`, borderColor: `${scoreColor(sc)}55` }]}>
                                                <Text style={[styles.workerScoreNum, { color: scoreColor(sc) }]}>{Math.round(sc)}</Text>
                                            </View>
                                        ) : worker.profileImageUri ? (
                                            <Image source={{ uri: worker.profileImageUri }} style={styles.workerAvatarPhoto} />
                                        ) : (
                                            <View style={[styles.workerAvatar, { backgroundColor: `${dotColor}22` }]}>
                                                <Icon name="person" size={18} color={dotColor} />
                                            </View>
                                        )}
                                        <View style={styles.workerInfo}>
                                            <Text style={styles.workerName}>{worker.name || 'Worker'}</Text>
                                            {worker.role ? <Text style={styles.workerRole}>{worker.role}</Text> : null}
                                        </View>
                                        {/* Safe score badge if available */}
                                        {sc != null ? (
                                            <View style={[styles.scorePill, { backgroundColor: `${scoreColor(sc)}22`, borderColor: `${scoreColor(sc)}55` }]}>
                                                <View style={[styles.scoreDot, { backgroundColor: scoreColor(sc) }]} />
                                                <Text style={[styles.scoreNum, { color: scoreColor(sc) }]}>{Math.round(sc)}</Text>
                                                <Text style={[styles.scoreLabel, { color: scoreColor(sc) }]}>{scoreLabel(sc).toUpperCase()}</Text>
                                            </View>
                                        ) : (
                                            <View style={[styles.statusChip, { backgroundColor: `${workerStatusColor(worker.status)}22` }]}>
                                                <View style={[styles.statusDot, { backgroundColor: workerStatusColor(worker.status) }]} />
                                                <Text style={[styles.statusChipText, { color: workerStatusColor(worker.status) }]}>
                                                    {(worker.status || 'ACTIVE').replace('_', ' ')}
                                                </Text>
                                            </View>
                                        )}
                                    </TouchableOpacity>
                                );
                            })}
                        </>
                    )}

                    <View style={{ height: 40 }} />
                </ScrollView>
            </Animated.View>
        </View>
    );
}

// ── Styles ─────────────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    const isDark = colors.isDark;
    const headerBg  = isDark ? 'rgba(13,17,23,0.88)'    : 'rgba(248,250,252,0.92)';
    const statsBg   = isDark ? 'rgba(13,17,23,0.9)'     : 'rgba(248,250,252,0.95)';
    const markerBg  = isDark ? '#1e293b'                 : '#ffffff';
    const markerBorder = isDark ? '#334155'              : '#cbd5e1';
    const labelBg   = isDark ? 'rgba(13,17,23,0.85)'    : 'rgba(248,250,252,0.9)';
    const labelText = isDark ? '#e2e8f0'                 : '#0f172a';
    const incidentMarkerBg = isDark ? 'rgba(13,17,23,0.9)' : 'rgba(248,250,252,0.95)';
    const handleBarColor   = isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)';
    const dividerColor     = isDark ? 'rgba(255,255,255,0.08)' : colors.border;
    const iconBtnBg        = isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)';

    return StyleSheet.create({
        container: { flex: 1, backgroundColor: colors.bgTertiary },

        header: {
            position: 'absolute', top: 0, left: 0, right: 0,
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
            paddingTop: Platform.OS === 'ios' ? 56 : 36,
            paddingHorizontal: 16, paddingBottom: 12,
            backgroundColor: headerBg,
            borderBottomWidth: 1, borderBottomColor: colors.borderSubtle,
        },
        headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 10 },
        commanderBadge: {
            width: 40, height: 40, borderRadius: 12,
            backgroundColor: 'rgba(167,139,250,0.15)',
            borderWidth: 1, borderColor: 'rgba(167,139,250,0.3)',
            alignItems: 'center', justifyContent: 'center',
        },
        headerTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
        headerSubRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 1 },
        headerSub: { fontSize: 10, fontWeight: '700', color: '#a78bfa', letterSpacing: 1.5 },
        wsDot: { width: 6, height: 6, borderRadius: 3 },
        headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
        iconBtn: {
            width: 34, height: 34, borderRadius: 10,
            backgroundColor: iconBtnBg,
            alignItems: 'center', justifyContent: 'center',
        },

        statsBar: {
            position: 'absolute',
            top: Platform.OS === 'ios' ? 116 : 96,
            left: 16, right: 16,
            flexDirection: 'row', alignItems: 'center',
            backgroundColor: statsBg,
            borderRadius: 12, borderWidth: 1, borderColor: colors.borderSubtle,
            paddingVertical: 10, paddingHorizontal: 16,
        },
        statItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
        statDot: { width: 7, height: 7, borderRadius: 4 },
        statValue: { fontSize: 16, fontWeight: '800', color: colors.text },
        statLabel: { fontSize: 11, color: colors.textMuted, fontWeight: '600' },
        statDivider: { width: 1, height: 24, backgroundColor: dividerColor, marginHorizontal: 4 },

        workerMarker: { alignItems: 'center' },
        workerMarkerBubble: {
            width: 32, height: 32, borderRadius: 16,
            backgroundColor: markerBg, borderWidth: 2, borderColor: markerBorder,
            alignItems: 'center', justifyContent: 'center',
            overflow: 'hidden',
        },
        workerMarkerPhoto: { width: 32, height: 32, borderRadius: 16 },
        workerLabel: {
            marginTop: 3, backgroundColor: labelBg,
            paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
        },
        workerLabelText: { fontSize: 10, color: labelText, fontWeight: '700' },
        incidentMarker: {
            width: 34, height: 34, borderRadius: 8,
            backgroundColor: incidentMarkerBg, borderWidth: 2,
            alignItems: 'center', justifyContent: 'center',
        },

        panel: {
            position: 'absolute', bottom: 0, left: 0, right: 0,
            backgroundColor: colors.bgCard,
            borderTopLeftRadius: 24, borderTopRightRadius: 24,
            borderTopWidth: 1, borderColor: colors.borderSubtle,
            overflow: 'hidden',
        },
        panelHandle: { paddingBottom: 8, paddingTop: 12, paddingHorizontal: 16 },
        handleBar: {
            width: 36, height: 4, backgroundColor: handleBarColor,
            borderRadius: 2, alignSelf: 'center', marginBottom: 12,
        },
        panelTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        panelTitle: { flex: 1, fontSize: 11, fontWeight: '800', color: colors.textMuted, letterSpacing: 1 },
        livePill: {
            flexDirection: 'row', alignItems: 'center',
            backgroundColor: 'rgba(239,68,68,0.12)',
            paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, gap: 4,
        },
        liveDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#ef4444' },
        liveText: { fontSize: 10, fontWeight: '800', color: '#ef4444' },
        panelScroll: { flex: 1, paddingHorizontal: 16 },

        emptyState: { alignItems: 'center', paddingVertical: 10, gap: 8 },
        emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
        emptySubtitle: { fontSize: 13, color: colors.textMuted, textAlign: 'center' },

        incidentCard: {
            backgroundColor: colors.bgCard, borderRadius: 14,
            borderWidth: 1, padding: 14, marginBottom: 10,
        },
        cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, gap: 10 },
        catIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
        cardMeta: { flex: 1 },
        cardType: { fontSize: 12, fontWeight: '800' },
        cardNumber: { fontSize: 10, color: colors.textMuted, fontFamily: 'monospace', marginTop: 1 },

        scorePill: {
            flexDirection: 'row', alignItems: 'center',
            paddingHorizontal: 7, paddingVertical: 4,
            borderRadius: 8, borderWidth: 1, gap: 3,
        },
        scoreDot: { width: 6, height: 6, borderRadius: 3 },
        scoreNum: { fontSize: 11, fontWeight: '800' },
        scoreLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.3 },

        cardDesc: { fontSize: 13, color: colors.textSecondary, lineHeight: 19, marginBottom: 10 },
        cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
        locationRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 3 },
        locationText: { fontSize: 11, color: colors.textMuted, flex: 1 },
        cardFooterRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
        timeText: { fontSize: 11, color: colors.textMuted },
        desktopHint: {
            flexDirection: 'row', alignItems: 'center', gap: 3,
            backgroundColor: 'rgba(167,139,250,0.12)',
            paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6,
        },
        desktopHintText: { fontSize: 10, color: '#a78bfa', fontWeight: '700' },

        sectionDivider: {
            fontSize: 10, fontWeight: '800', color: colors.textMuted,
            letterSpacing: 1, marginTop: 16, marginBottom: 10,
        },

        workerRow: {
            flexDirection: 'row', alignItems: 'center',
            backgroundColor: colors.bgCard, borderRadius: 12,
            padding: 12, marginBottom: 8, gap: 10,
            borderWidth: 1, borderColor: colors.borderSubtle,
        },
        workerAvatar: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
        workerAvatarPhoto: { width: 38, height: 38, borderRadius: 10 },
        workerScoreAvatar: { borderWidth: 1.5 },
        workerScoreNum: { fontSize: 13, fontWeight: '800' },
        workerInfo: { flex: 1 },
        workerName: { fontSize: 13, fontWeight: '700', color: colors.text },
        workerRole: { fontSize: 11, color: colors.textMuted, marginTop: 1 },
        statusChip: {
            flexDirection: 'row', alignItems: 'center',
            paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, gap: 4,
        },
        statusDot: { width: 6, height: 6, borderRadius: 3 },
        statusChipText: { fontSize: 10, fontWeight: '700' },
    });
}
