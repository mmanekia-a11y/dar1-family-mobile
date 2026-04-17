import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    Alert,
    RefreshControl,
    Linking,
    Platform,
    PermissionsAndroid,
} from 'react-native';
import Geolocation from '@react-native-community/geolocation';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IncidentCategory, Incident, ResponderStatus, TimelineEntry, ResolutionType } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getCurrentTimestamp } from '../utils/storage';
import { getSimulatedAIResponse } from '../utils/hardcodedAI';
import { fetchActiveIncidents, fetchAllIncidents, mapBackendIncident, severityLabel, severityColor } from '../utils/incidentApi';
import { useTheme } from '../contexts/ThemeContext';

type RootStackParamList = {
    Idle: undefined;
    Login: undefined;
    ResponderDashboard: undefined;
    ResponderLogin: undefined;
    IncomingAlert: {
        incident: Incident;
    };
    Timeline: {
        category: IncidentCategory;
        incidentId: string;
        initialTimeline: TimelineEntry[];
    };
    Settings: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'ResponderDashboard'>;

export default function ResponderDashboardScreen({ navigation }: Props) {
    const { authState, logout, updateStatus } = useAuth();
    const profile = authState.responderProfile;
    const [activeIncidents, setActiveIncidents] = useState<Incident[]>([]);
    const [recentIncidents, setRecentIncidents] = useState<Incident[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    // Fetch incidents from backend
    const loadIncidents = useCallback(async () => {
        try {
            const active = await fetchActiveIncidents();
            setActiveIncidents(active.map(mapBackendIncident));

            const all = await fetchAllIncidents();
            const recent = all
                .filter(inc => inc.status?.toLowerCase() === 'resolved')
                .slice(0, 5)
                .map(inc => ({ ...mapBackendIncident(inc), status: 'RESOLVED', resolution: 'RESOLVED' }));
            setRecentIncidents(recent);
        } catch (e) {
            console.error('Error loading incidents:', e);
        }
    }, []);

    useEffect(() => {
        loadIncidents();
        const interval = setInterval(loadIncidents, 5000);
        return () => clearInterval(interval);
    }, [loadIncidents]);

    // Permissions Request
    useEffect(() => {
        const requestPermissions = async () => {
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
        };
        requestPermissions();
    }, []);

    // Location Tracking
    useEffect(() => {
        if (profile?.status === 'OFF_DUTY') return;

        console.log('[Location Tracker] Starting location watch for Responder...');
        const watchId = Geolocation.watchPosition(
            (position) => {
                const { latitude, longitude } = position.coords;
                console.log(`[Location Tracker] Responder Lat: ${latitude.toFixed(6)}, Lng: ${longitude.toFixed(6)}`);
                // Send to the backend
                import('../utils/apiClient').then(({ api }) => {
                    api.post('/locations', { latitude, longitude }).catch(e => console.log('Location sync error', e));
                });
            },
            (error) => {
                console.log('[Location Tracker] Error:', error.message);
            },
            { enableHighAccuracy: true, distanceFilter: 10, interval: 5000, fastestInterval: 2000 }
        );

        return () => {
            Geolocation.clearWatch(watchId);
            console.log('[Location Tracker] Stopped responder location watch.');
        };
    }, [profile?.status]);

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        await loadIncidents();
        setRefreshing(false);
    }, [loadIncidents]);

    const handleStatusChange = useCallback(async (status: ResponderStatus) => {
        await updateStatus(status);
    }, [updateStatus]);

    const handleSignOut = useCallback(async () => {
        Alert.alert(
            'Sign Out',
            'Are you sure you want to sign out?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Sign Out',
                    style: 'destructive',
                    onPress: async () => {
                        await logout();
                        navigation.reset({
                            index: 0,
                            routes: [{ name: 'Login' }],
                        });
                    },
                },
            ],
        );
    }, [logout, navigation]);

    const handleSimulateAlert = useCallback(() => {
        const mockIncident: Incident = {
            id: `INC-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`,
            category: ['MEDICAL', 'FIRE', 'SECURITY'][Math.floor(Math.random() * 3)] as IncidentCategory,
            status: 'INCOMING',
            reporterDescription: 'Someone is reporting an emergency via voice. Person appears to be in distress near the main building.',
            location: {
                latitude: 37.79125,
                longitude: -122.4294,
                address: '123 Main Street, Building A',
            },
            timestamp: new Date().toISOString(),
        };
        navigation.navigate('IncomingAlert', { incident: mockIncident });
    }, [navigation]);

    const handleViewIncident = useCallback((incident: Incident) => {
        if (incident.category) {
            const aiResponse = getSimulatedAIResponse(incident.category);
            const initialTimeline: TimelineEntry[] = [
                {
                    id: `report-${Date.now()}`,
                    type: 'USER_UPDATE',
                    badge: 'TEXT',
                    timestamp: getCurrentTimestamp(),
                    content: incident.reporterDescription,
                },
                {
                    id: `ai-action-${Date.now()}`,
                    type: 'AI_ACTION',
                    badge: 'ACTION',
                    timestamp: getCurrentTimestamp(),
                    content: aiResponse.actions[0],
                },
            ];
            navigation.navigate('Timeline', {
                category: incident.category,
                incidentId: incident.id,
                initialTimeline,
            });
        }
    }, [navigation]);

    const getStatusColor = (status: ResponderStatus) => {
        switch (status) {
            case 'AVAILABLE': return '#10b981';
            case 'ON_SCENE': return '#f59e0b';
            case 'EN_ROUTE': return '#3b82f6';
            case 'OFF_DUTY': return '#64748b';
        }
    };

    const getCategoryColor = (category: IncidentCategory) => {
        if (category === 'MEDICAL') return '#ef4444';
        if (category === 'FIRE') return '#f97316';
        return '#3b82f6';
    };

    const getCategoryIcon = (category: IncidentCategory) => {
        if (category === 'MEDICAL') return 'medical-services';
        if (category === 'FIRE') return 'local-fire-department';
        return 'security';
    };

    const getResolutionLabel = (resolution?: string) => {
        switch (resolution) {
            case 'RESOLVED': return 'Resolved';
            case 'HANDED_OFF': return 'Handed Off';
            case 'FALSE_ALARM': return 'False Alarm';
            case 'ESCALATED': return 'Escalated';
            default: return 'Closed';
        }
    };

    const timeAgo = (dateStr: string) => {
        const now = Date.now();
        const then = new Date(dateStr).getTime();
        const diff = Math.floor((now - then) / 1000);
        if (diff < 60) return `${diff}s ago`;
        if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
        return `${Math.floor(diff / 86400)}d ago`;
    };

    const currentStatus = profile?.status || 'AVAILABLE';

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={styles.header}>
                <View style={styles.headerLeft}>
                    <View style={styles.avatarContainer}>
                        <Icon name="person" size={28} color="#3b82f6" />
                    </View>
                    <View style={styles.headerInfo}>
                        <Text style={styles.headerName}>{profile?.name || 'Responder'}</Text>
                        <View style={styles.roleBadge}>
                            <Text style={styles.roleText}>{profile?.role || 'Responder'}</Text>
                        </View>
                    </View>
                </View>
                <TouchableOpacity onPress={() => navigation.navigate('Settings')}>
                    <Icon name="settings" size={24} color={colors.textSecondary} />
                </TouchableOpacity>
            </View>

            <ScrollView
                style={styles.content}
                showsVerticalScrollIndicator={false}
                refreshControl={
                    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#3b82f6" />
                }
            >
                {/* Status Toggle */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>YOUR STATUS</Text>
                    <View style={styles.statusCard}>
                        <View style={[styles.statusIndicator, { backgroundColor: getStatusColor(currentStatus) }]} />
                        <View style={styles.statusToggle}>
                            {(['AVAILABLE', 'OFF_DUTY'] as ResponderStatus[]).map((status) => (
                                <TouchableOpacity
                                    key={status}
                                    style={[
                                        styles.statusButton,
                                        currentStatus === status && {
                                            backgroundColor: `${getStatusColor(status)}22`,
                                            borderColor: getStatusColor(status),
                                        },
                                    ]}
                                    onPress={() => handleStatusChange(status)}>
                                    <View style={[styles.statusDot, { backgroundColor: getStatusColor(status) }]} />
                                    <Text style={[
                                        styles.statusButtonText,
                                        currentStatus === status && { color: getStatusColor(status) },
                                    ]}>
                                        {status.replace('_', ' ')}
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </View>
                </View>

                {/* Active Incidents */}
                {activeIncidents.length > 0 ? (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>
                            ACTIVE INCIDENTS ({activeIncidents.length})
                        </Text>
                        {activeIncidents.map(incident => (
                            <TouchableOpacity
                                key={incident.id}
                                style={[styles.activeIncidentCard, { borderColor: getCategoryColor(incident.category) }]}
                                onPress={() => handleViewIncident(incident)}>
                                <View style={styles.activeIncidentHeader}>
                                    <View style={[styles.categoryIconSmall, { backgroundColor: getCategoryColor(incident.category) }]}>
                                        <Icon name={getCategoryIcon(incident.category)} size={20} color="#fff" />
                                    </View>
                                    <View style={styles.activeIncidentInfo}>
                                        <Text style={[styles.activeIncidentCategory, { color: getCategoryColor(incident.category) }]}>
                                            {((incident as any).emergency_type || incident.category) + ' EMERGENCY'}
                                        </Text>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
                                            <Text style={styles.activeIncidentId}>#{(incident as any).incident_number || incident.id.slice(0, 8)}</Text>
                                        </View>
                                    </View>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                        <View style={[styles.severityBadge, {
                                        backgroundColor: `${(incident as any).severityColor || '#f59e0b'}22`,
                                    }]}>
                                        <Text style={[styles.severityText, {
                                            color: (incident as any).severityColor || '#f59e0b',
                                        }]}>{(incident as any).severityLabel || 'MED'}</Text>
                                    </View>
                                        <View style={styles.liveBadge}>
                                            <View style={styles.liveDot} />
                                            <Text style={styles.liveText}>LIVE</Text>
                                        </View>
                                    </View>
                                </View>
                                <Text style={styles.activeIncidentDesc} numberOfLines={2}>
                                    {incident.reporterDescription}
                                </Text>
                                {incident.location?.address && (
                                    <View style={styles.locationRow}>
                                        <Icon name="place" size={14} color={colors.textMuted} />
                                        <Text style={styles.locationText}>{incident.location.address}</Text>
                                    </View>
                                )}
                                <Text style={styles.timeText}>{timeAgo(incident.timestamp)}</Text>
                                <TouchableOpacity style={styles.viewButton} onPress={() => handleViewIncident(incident)}>
                                    <Text style={styles.viewButtonText}>VIEW INCIDENT</Text>
                                    <Icon name="arrow-forward" size={16} color="#fff" />
                                </TouchableOpacity>
                                {incident.location && (
                                    <TouchableOpacity
                                        style={styles.navigateButton}
                                        onPress={() => {
                                            const lat = incident.location!.latitude;
                                            const lng = incident.location!.longitude;
                                            const url = Platform.select({
                                                ios: `maps://app?daddr=${lat},${lng}&dirflg=d`,
                                                android: `google.navigation:q=${lat},${lng}&mode=d`,
                                            }) || `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
                                            Linking.openURL(url).catch(() => {
                                                Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`);
                                            });
                                        }}
                                    >
                                        <Icon name="navigation" size={16} color="#10b981" />
                                        <Text style={styles.navigateButtonText}>NAVIGATE TO WORKER</Text>
                                    </TouchableOpacity>
                                )}
                            </TouchableOpacity>
                        ))}
                    </View>
                ) : (
                    <View style={styles.section}>
                        <Text style={styles.sectionTitle}>ACTIVE INCIDENT</Text>
                        <View style={styles.noIncidentCard}>
                            <Icon name="check-circle" size={40} color="#10b981" />
                            <Text style={styles.noIncidentText}>No active incidents</Text>
                            <Text style={styles.noIncidentSub}>
                                You'll be notified when an emergency is reported
                            </Text>
                        </View>

                        {/* Simulate Alert Button — for testing */}
                        <TouchableOpacity style={styles.simulateButton} onPress={handleSimulateAlert}>
                            <Icon name="notifications-active" size={18} color="#f59e0b" />
                            <Text style={styles.simulateText}>Simulate Incoming Alert</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {/* Recent Incidents */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>
                        RECENT INCIDENTS {recentIncidents.length > 0 ? `(${recentIncidents.length})` : ''}
                    </Text>
                    {recentIncidents.length === 0 ? (
                        <View style={styles.emptyRecent}>
                            <Icon name="history" size={24} color={colors.textMuted} />
                            <Text style={styles.emptyRecentText}>No resolved incidents yet</Text>
                        </View>
                    ) : recentIncidents.map((incident) => (
                        <TouchableOpacity
                            key={incident.id}
                            style={styles.recentCard}
                            onPress={() => handleViewIncident(incident)}>
                            <View style={[styles.recentIcon, { backgroundColor: `${getCategoryColor(incident.category)}22` }]}>
                                <Icon name={getCategoryIcon(incident.category)} size={18} color={getCategoryColor(incident.category)} />
                            </View>
                            <View style={styles.recentInfo}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                                    <Text style={[styles.recentCategory, { marginBottom: 0 }]}>{incident.category}</Text>
                                    <View style={[styles.severityBadge, {
                                        backgroundColor: incident.severity === 'HIGH' ? 'rgba(239, 68, 68, 0.15)' : incident.severity === 'MEDIUM' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(59, 130, 246, 0.15)',
                                    }]}>
                                        <Text style={[styles.severityText, {
                                            color: incident.severity === 'HIGH' ? '#ef4444' : incident.severity === 'MEDIUM' ? '#f59e0b' : '#3b82f6'
                                        }]}>{incident.severity}</Text>
                                    </View>
                                </View>
                                <Text style={styles.recentDesc} numberOfLines={1}>{incident.reporterDescription}</Text>
                                <Text style={styles.recentMeta}>
                                    {timeAgo(incident.timestamp)} • {getResolutionLabel(incident.resolution)}
                                </Text>
                            </View>
                            <Icon name="chevron-right" size={20} color={colors.textMuted} />
                        </TouchableOpacity>
                    ))}
                </View>

                {/* Sign Out */}
                <TouchableOpacity style={styles.signOutButton} onPress={handleSignOut}>
                    <Icon name="logout" size={20} color="#ef4444" />
                    <Text style={styles.signOutText}>Sign Out</Text>
                </TouchableOpacity>

                <View style={{ height: 40 }} />
            </ScrollView>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 56,
            paddingHorizontal: 20,
            paddingBottom: 20,
            borderBottomWidth: 1,
            borderBottomColor: colors.borderSubtle,
        },
        headerLeft: {
            flexDirection: 'row',
            alignItems: 'center',
        },
        avatarContainer: {
            width: 48,
            height: 48,
            borderRadius: 16,
            backgroundColor: 'rgba(59, 130, 246, 0.15)',
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 12,
        },
        headerInfo: {
            justifyContent: 'center',
        },
        headerName: {
            fontSize: 18,
            fontWeight: 'bold',
            color: colors.text,
            marginBottom: 4,
        },
        roleBadge: {
            backgroundColor: 'rgba(59, 130, 246, 0.15)',
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 6,
            alignSelf: 'flex-start',
        },
        roleText: {
            fontSize: 10,
            fontWeight: '700',
            color: '#3b82f6',
        },
        content: {
            flex: 1,
        },
        section: {
            padding: 20,
            paddingBottom: 4,
        },
        sectionTitle: {
            fontSize: 11,
            fontWeight: '800',
            color: colors.textMuted,
            letterSpacing: 1,
            marginBottom: 12,
        },
        // Status
        statusCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 6,
        },
        statusIndicator: {
            width: 8,
            height: 8,
            borderRadius: 4,
            marginHorizontal: 10,
        },
        statusToggle: {
            flex: 1,
            flexDirection: 'row',
            gap: 6,
        },
        statusButton: {
            flex: 1,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: 'transparent',
            gap: 6,
        },
        statusDot: {
            width: 8,
            height: 8,
            borderRadius: 4,
        },
        statusButtonText: {
            fontSize: 12,
            fontWeight: '700',
            color: colors.textSecondary,
        },
        // Active Incident
        activeIncidentCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 16,
            borderWidth: 1,
            marginBottom: 10,
        },
        activeIncidentHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            marginBottom: 12,
        },
        categoryIconSmall: {
            width: 36,
            height: 36,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 10,
        },
        activeIncidentInfo: {
            flex: 1,
        },
        activeIncidentCategory: {
            fontSize: 13,
            fontWeight: 'bold',
        },
        activeIncidentId: {
            fontSize: 10,
            color: colors.textMuted,
            fontFamily: 'monospace',
        },
        severityBadge: {
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 8,
            justifyContent: 'center',
            alignItems: 'center',
        },
        severityText: {
            fontSize: 10,
            fontWeight: '800',
            letterSpacing: 0.5,
        },
        liveBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: 'rgba(239, 68, 68, 0.15)',
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 8,
            gap: 4,
        },
        liveDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: '#ef4444',
        },
        liveText: {
            fontSize: 10,
            fontWeight: '800',
            color: '#ef4444',
        },
        activeIncidentDesc: {
            fontSize: 13,
            color: colors.text,
            lineHeight: 20,
            marginBottom: 8,
        },
        locationRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            marginBottom: 4,
        },
        locationText: {
            fontSize: 12,
            color: colors.textMuted,
        },
        timeText: {
            fontSize: 11,
            color: colors.textMuted,
            marginBottom: 14,
        },
        viewButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#3b82f6',
            paddingVertical: 12,
            borderRadius: 10,
            gap: 6,
        },
        viewButtonText: {
            fontSize: 13,
            fontWeight: '700',
            color: '#fff',
        },
        // No Incident
        noIncidentCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 32,
            alignItems: 'center',
        },
        noIncidentText: {
            fontSize: 16,
            fontWeight: '600',
            color: colors.text,
            marginTop: 12,
        },
        noIncidentSub: {
            fontSize: 13,
            color: colors.textMuted,
            marginTop: 6,
            textAlign: 'center',
        },
        simulateButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            borderWidth: 1,
            borderColor: 'rgba(245, 158, 11, 0.3)',
            borderRadius: 12,
            paddingVertical: 12,
            marginTop: 12,
            gap: 8,
        },
        simulateText: {
            fontSize: 13,
            fontWeight: '600',
            color: '#f59e0b',
        },
        // Empty recent
        emptyRecent: {
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            padding: 24,
            alignItems: 'center',
            gap: 8,
        },
        emptyRecentText: {
            fontSize: 13,
            color: colors.textMuted,
        },
        // Recent
        recentCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            padding: 14,
            marginBottom: 8,
        },
        recentIcon: {
            width: 38,
            height: 38,
            borderRadius: 10,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 12,
        },
        recentInfo: {
            flex: 1,
        },
        recentCategory: {
            fontSize: 12,
            fontWeight: '700',
            color: colors.text,
            marginBottom: 2,
        },
        recentDesc: {
            fontSize: 12,
            color: colors.textSecondary,
            marginBottom: 4,
        },
        recentMeta: {
            fontSize: 10,
            color: colors.textMuted,
        },
        // Sign Out
        signOutButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            marginHorizontal: 20,
            marginTop: 12,
            paddingVertical: 14,
            backgroundColor: 'rgba(239, 68, 68, 0.08)',
            borderWidth: 1,
            borderColor: 'rgba(239, 68, 68, 0.2)',
            borderRadius: 12,
            gap: 8,
        },
        signOutText: {
            fontSize: 14,
            fontWeight: '600',
            color: '#ef4444',
        },
        navigateButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: 'rgba(16, 185, 129, 0.12)',
            borderWidth: 1,
            borderColor: 'rgba(16, 185, 129, 0.3)',
            paddingVertical: 12,
            borderRadius: 10,
            gap: 6,
            marginTop: 8,
        },
        navigateButtonText: {
            fontSize: 13,
            fontWeight: '700',
            color: '#10b981',
        },
    });
}
