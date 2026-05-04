import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    StyleSheet,
    ScrollView,
    StatusBar,
    TouchableOpacity,
    ActivityIndicator,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { loadIncidentHistory } from '../utils/storage';
import type { IncidentDetails, IncidentCategory } from '../types';
import { useTheme } from '../contexts/ThemeContext';
import FeedbackButton from '../components/FeedbackButton';

type RootStackParamList = {
    Settings: undefined;
    IncidentHistory: undefined;
};

type Props = NativeStackScreenProps<RootStackParamList, 'IncidentHistory'>;

const getCategoryIcon = (category: IncidentCategory) => {
    switch (category) {
        case 'MEDICAL': return 'medical-services';
        case 'FIRE': return 'local-fire-department';
        case 'SECURITY': return 'security';
        default: return 'warning';
    }
};

const getCategoryColor = (category: IncidentCategory) => {
    switch (category) {
        case 'MEDICAL': return '#ef4444';
        case 'FIRE': return '#f97316';
        case 'SECURITY': return '#3b82f6';
        default: return '#94a3b8';
    }
};

export default function IncidentHistoryScreen({ navigation }: Props) {
    const [incidents, setIncidents] = useState<IncidentDetails[]>([]);
    const [loading, setLoading] = useState(true);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    useEffect(() => {
        loadIncidentHistory().then(data => {
            setIncidents(data);
            setLoading(false);
        });
    }, []);

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()}>
                    <Icon name="arrow-back-ios" size={24} color={colors.text} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>INCIDENT HISTORY</Text>
                <FeedbackButton screenName="IncidentHistory" />
            </View>

            {loading ? (
                <View style={styles.loadingContainer}>
                    <ActivityIndicator size="large" color="#3b82f6" />
                </View>
            ) : incidents.length === 0 ? (
                <View style={styles.emptyContainer}>
                    <View style={styles.emptyIcon}>
                        <Icon name="history" size={48} color={colors.borderStrong} />
                    </View>
                    <Text style={styles.emptyTitle}>No Incidents Yet</Text>
                    <Text style={styles.emptySubtitle}>
                        Your incident history will appear here after you report an emergency.
                    </Text>
                </View>
            ) : (
                <ScrollView style={styles.content}>
                    <Text style={styles.countLabel}>
                        {incidents.length} incident{incidents.length !== 1 ? 's' : ''} recorded
                    </Text>
                    {incidents.map((incident, index) => {
                        const color = getCategoryColor(incident.category);
                        return (
                            <View key={index} style={styles.incidentCard}>
                                <View style={[styles.categoryIcon, { backgroundColor: `${color}15` }]}>
                                    <Icon
                                        name={getCategoryIcon(incident.category)}
                                        size={22}
                                        color={color}
                                    />
                                </View>
                                <View style={styles.incidentInfo}>
                                    <View style={styles.incidentHeader}>
                                        <Text style={[styles.categoryLabel, { color }]}>
                                            {incident.category || 'UNKNOWN'}
                                        </Text>
                                    </View>
                                    <Text style={styles.incidentDescription} numberOfLines={2}>
                                        {incident.description || 'No description available'}
                                    </Text>
                                    {incident.location && (
                                        <View style={styles.locationRow}>
                                            <Icon name="location-on" size={12} color={colors.textMuted} />
                                            <Text style={styles.locationText}>
                                                {incident.location.address ||
                                                    `${incident.location.lat?.toFixed(4)}, ${incident.location.lng?.toFixed(4)}`}
                                            </Text>
                                        </View>
                                    )}
                                </View>
                                <Icon name="chevron-right" size={20} color={colors.borderStrong} />
                            </View>
                        );
                    })}
                </ScrollView>
            )}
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
            paddingTop: 60,
            paddingHorizontal: 20,
            paddingBottom: 20,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        headerTitle: {
            fontSize: 16,
            fontWeight: 'bold',
            color: colors.text,
            letterSpacing: 1,
        },
        loadingContainer: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
        },
        emptyContainer: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 40,
        },
        emptyIcon: {
            width: 80,
            height: 80,
            borderRadius: 40,
            backgroundColor: colors.borderSubtle,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 20,
        },
        emptyTitle: {
            fontSize: 20,
            fontWeight: 'bold',
            color: colors.textMuted,
            marginBottom: 8,
        },
        emptySubtitle: {
            fontSize: 14,
            color: colors.textMuted,
            textAlign: 'center',
            lineHeight: 20,
        },
        content: {
            flex: 1,
            padding: 20,
        },
        countLabel: {
            fontSize: 12,
            color: colors.textMuted,
            fontWeight: '600',
            marginBottom: 16,
            textTransform: 'uppercase',
            letterSpacing: 0.5,
        },
        incidentCard: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            padding: 16,
            marginBottom: 10,
            borderWidth: 1,
            borderColor: colors.borderSubtle,
        },
        categoryIcon: {
            width: 44,
            height: 44,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 14,
        },
        incidentInfo: {
            flex: 1,
        },
        incidentHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 4,
        },
        categoryLabel: {
            fontSize: 12,
            fontWeight: '700',
            letterSpacing: 0.5,
        },
        incidentDescription: {
            fontSize: 14,
            color: colors.text,
            lineHeight: 20,
            marginBottom: 4,
        },
        locationRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
        },
        locationText: {
            fontSize: 11,
            color: colors.textMuted,
        },
    });
}
