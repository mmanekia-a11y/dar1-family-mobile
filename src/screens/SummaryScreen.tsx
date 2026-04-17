import React, { useEffect, useState, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    Linking,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IncidentCategory, IncidentSummary } from '../types';
import { fetchEvidence, getEvidenceFileUrl, type EvidenceItem } from '../utils/mediaApi';
import { useTheme } from '../contexts/ThemeContext';

type RootStackParamList = {
    Idle: undefined;
    Timeline: any;
    Summary: {
        incidentId: string;
        category: IncidentCategory;
        incidentData?: IncidentSummary;
    };
};

type Props = NativeStackScreenProps<RootStackParamList, 'Summary'>;

export default function SummaryScreen({ route, navigation }: Props) {
    const { incidentId, category, incidentData } = route.params;
    const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    useEffect(() => {
        fetchEvidence(incidentId).then(setEvidence).catch(() => {});
    }, [incidentId]);

    const openEvidence = async (item: EvidenceItem) => {
        const url = item.url || await getEvidenceFileUrl(item.id);
        Linking.openURL(url).catch(() => {});
    };

    // Mock data for demonstration
    const summary: IncidentSummary = incidentData || {
        incidentId,
        category,
        startTime: '2026-02-12 17:45:00',
        endTime: '2026-02-12 18:23:00',
        duration: 38,
        location: {
            latitude: 37.79125,
            longitude: -122.4294,
            address: '123 Emergency Street, San Francisco, CA',
        },
        respondersCount: 3,
        actionsCount: 12,
        status: 'RESOLVED',
        resolution: 'Patient stabilized and transported to UCSF Medical Center. Fire contained and extinguished. Area secured.',
    };

    const categoryColor =
        category === 'MEDICAL' ? '#ef4444' : category === 'FIRE' ? '#f97316' : '#3b82f6';

    const getStatusColor = (status: IncidentSummary['status']) => {
        switch (status) {
            case 'ACTIVE':
                return '#f59e0b';
            case 'RESOLVED':
                return '#10b981';
            case 'CANCELLED':
                return '#64748b';
            default:
                return '#94a3b8';
        }
    };

    const handleExport = () => {
        // TODO: Implement export functionality
        console.log('Export incident summary');
    };

    const handleClose = () => {
        navigation.navigate('Idle');
    };

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={[styles.header, { borderBottomColor: categoryColor }]}>
                <TouchableOpacity onPress={() => navigation.goBack()}>
                    <Icon name="arrow-back-ios" size={24} color={colors.text} />
                </TouchableOpacity>
                <View style={styles.headerCenter}>
                    <Text style={styles.headerTitle}>INCIDENT SUMMARY</Text>
                    <Text style={styles.incidentId}>#{incidentId}</Text>
                </View>
                <TouchableOpacity onPress={handleExport}>
                    <Icon name="share" size={24} color="#3b82f6" />
                </TouchableOpacity>
            </View>

            <ScrollView style={styles.content}>
                {/* Status Badge */}
                <View
                    style={[
                        styles.statusBadge,
                        { backgroundColor: `${getStatusColor(summary.status)}33` },
                    ]}>
                    <Icon
                        name={
                            summary.status === 'RESOLVED'
                                ? 'check-circle'
                                : summary.status === 'ACTIVE'
                                    ? 'pending'
                                    : 'cancel'
                        }
                        size={24}
                        color={getStatusColor(summary.status)}
                    />
                    <Text style={[styles.statusText, { color: getStatusColor(summary.status) }]}>
                        {summary.status}
                    </Text>
                </View>

                {/* Category & Type */}
                <View style={styles.card}>
                    <Text style={styles.cardTitle}>INCIDENT DETAILS</Text>
                    <View style={styles.detailRow}>
                        <Text style={styles.detailLabel}>Category</Text>
                        <View style={[styles.categoryPill, { backgroundColor: `${categoryColor}33` }]}>
                            <Icon
                                name={
                                    category === 'MEDICAL'
                                        ? 'medical-services'
                                        : category === 'FIRE'
                                            ? 'local-fire-department'
                                            : 'security'
                                }
                                size={16}
                                color={categoryColor}
                            />
                            <Text style={[styles.categoryText, { color: categoryColor }]}>
                                {category}
                            </Text>
                        </View>
                    </View>
                    <View style={styles.detailRow}>
                        <Text style={styles.detailLabel}>Location</Text>
                        <Text style={styles.detailValue}>{summary.location?.address || 'N/A'}</Text>
                    </View>
                </View>

                {/* Timeline */}
                <View style={styles.card}>
                    <Text style={styles.cardTitle}>TIMELINE</Text>
                    <View style={styles.timelineRow}>
                        <View style={styles.timelineItem}>
                            <Icon name="play-circle-outline" size={20} color="#3b82f6" />
                            <Text style={styles.timelineLabel}>Started</Text>
                            <Text style={styles.timelineValue}>{summary.startTime}</Text>
                        </View>
                        <View style={styles.timelineDivider} />
                        <View style={styles.timelineItem}>
                            <Icon name="check-circle-outline" size={20} color="#10b981" />
                            <Text style={styles.timelineLabel}>Resolved</Text>
                            <Text style={styles.timelineValue}>{summary.endTime || 'Ongoing'}</Text>
                        </View>
                    </View>
                    <View style={styles.durationCard}>
                        <Icon name="timer" size={24} color="#f59e0b" />
                        <View style={styles.durationInfo}>
                            <Text style={styles.durationLabel}>Total Duration</Text>
                            <Text style={styles.durationValue}>{summary.duration} minutes</Text>
                        </View>
                    </View>
                </View>

                {/* Statistics */}
                <View style={styles.card}>
                    <Text style={styles.cardTitle}>RESPONSE STATISTICS</Text>
                    <View style={styles.statsGrid}>
                        <View style={styles.statCard}>
                            <Icon name="groups" size={32} color="#3b82f6" />
                            <Text style={styles.statValue}>{summary.respondersCount}</Text>
                            <Text style={styles.statLabel}>Responders</Text>
                        </View>
                        <View style={styles.statCard}>
                            <Icon name="assignment-turned-in" size={32} color="#10b981" />
                            <Text style={styles.statValue}>{summary.actionsCount}</Text>
                            <Text style={styles.statLabel}>Actions Taken</Text>
                        </View>
                    </View>
                </View>

                {/* Resolution */}
                {summary.resolution && (
                    <View style={styles.card}>
                        <Text style={styles.cardTitle}>RESOLUTION NOTES</Text>
                        <Text style={styles.resolutionText}>{summary.resolution}</Text>
                    </View>
                )}

                {/* Evidence */}
                {evidence.length > 0 && (
                    <View style={styles.card}>
                        <Text style={styles.cardTitle}>EVIDENCE ({evidence.length})</Text>
                        {evidence.map(item => (
                            <TouchableOpacity
                                key={item.id}
                                style={styles.evidenceRow}
                                onPress={() => openEvidence(item)}>
                                <Icon
                                    name={item.file_type === 'video' ? 'videocam' : item.file_type === 'audio' ? 'mic' : 'photo'}
                                    size={20}
                                    color={colors.textSecondary}
                                />
                                <Text style={styles.evidenceFilename} numberOfLines={1}>
                                    {item.filename || item.file_type}
                                </Text>
                                <Icon name="open-in-new" size={16} color="#3b82f6" />
                            </TouchableOpacity>
                        ))}
                    </View>
                )}

                {/* Actions */}
                <TouchableOpacity style={styles.exportButton} onPress={handleExport}>
                    <Icon name="picture-as-pdf" size={20} color="#fff" />
                    <Text style={styles.exportButtonText}>EXPORT REPORT</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.closeButton} onPress={handleClose}>
                    <Text style={styles.closeButtonText}>CLOSE INCIDENT</Text>
                </TouchableOpacity>

                <View style={styles.bottomPadding} />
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
            paddingTop: 50,
            paddingHorizontal: 16,
            paddingBottom: 16,
            backgroundColor: colors.bgTertiary,
            borderBottomWidth: 2,
        },
        headerCenter: {
            flex: 1,
            alignItems: 'center',
            marginHorizontal: 16,
        },
        headerTitle: {
            fontSize: 16,
            fontWeight: 'bold',
            color: colors.text,
        },
        incidentId: {
            fontSize: 10,
            color: colors.textMuted,
            fontFamily: 'monospace',
            marginTop: 2,
        },
        content: {
            flex: 1,
            padding: 16,
        },
        statusBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 20,
            borderRadius: 16,
            marginBottom: 20,
        },
        statusText: {
            fontSize: 20,
            fontWeight: 'bold',
            marginLeft: 12,
        },
        card: {
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            padding: 16,
            marginBottom: 16,
        },
        cardTitle: {
            fontSize: 12,
            fontWeight: 'bold',
            color: colors.textSecondary,
            marginBottom: 16,
        },
        detailRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingVertical: 12,
            borderBottomWidth: 1,
            borderBottomColor: colors.borderSubtle,
        },
        detailLabel: {
            fontSize: 13,
            color: colors.textSecondary,
        },
        detailValue: {
            fontSize: 13,
            color: colors.text,
            flex: 1,
            textAlign: 'right',
            marginLeft: 16,
        },
        categoryPill: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 20,
        },
        categoryText: {
            fontSize: 12,
            fontWeight: 'bold',
            marginLeft: 6,
        },
        timelineRow: {
            flexDirection: 'row',
            marginBottom: 16,
        },
        timelineItem: {
            flex: 1,
            alignItems: 'center',
        },
        timelineDivider: {
            width: 2,
            backgroundColor: colors.border,
            marginHorizontal: 16,
        },
        timelineLabel: {
            fontSize: 11,
            color: colors.textSecondary,
            marginTop: 8,
            marginBottom: 4,
        },
        timelineValue: {
            fontSize: 12,
            color: colors.text,
            fontFamily: 'monospace',
            textAlign: 'center',
        },
        durationCard: {
            flexDirection: 'row',
            backgroundColor: 'rgba(245, 158, 11, 0.1)',
            borderWidth: 1,
            borderColor: 'rgba(245, 158, 11, 0.3)',
            borderRadius: 8,
            padding: 12,
            alignItems: 'center',
        },
        durationInfo: {
            marginLeft: 12,
        },
        durationLabel: {
            fontSize: 11,
            color: colors.textSecondary,
        },
        durationValue: {
            fontSize: 16,
            fontWeight: 'bold',
            color: '#f59e0b',
        },
        statsGrid: {
            flexDirection: 'row',
            gap: 12,
        },
        statCard: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
            borderRadius: 8,
            padding: 16,
            alignItems: 'center',
        },
        statValue: {
            fontSize: 24,
            fontWeight: 'bold',
            color: colors.text,
            marginTop: 8,
            marginBottom: 4,
        },
        statLabel: {
            fontSize: 11,
            color: colors.textSecondary,
            textAlign: 'center',
        },
        resolutionText: {
            fontSize: 13,
            color: colors.text,
            lineHeight: 20,
        },
        exportButton: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#3b82f6',
            paddingVertical: 16,
            borderRadius: 12,
            marginBottom: 12,
        },
        exportButtonText: {
            fontSize: 14,
            fontWeight: 'bold',
            color: '#fff',
            marginLeft: 8,
        },
        closeButton: {
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.bgCard,
            borderWidth: 1,
            borderColor: colors.border,
            paddingVertical: 16,
            borderRadius: 12,
        },
        closeButtonText: {
            fontSize: 14,
            fontWeight: 'bold',
            color: colors.textSecondary,
        },
        bottomPadding: {
            height: 40,
        },
        evidenceRow: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingVertical: 10,
            borderBottomWidth: 1,
            borderBottomColor: colors.borderSubtle,
            gap: 10,
        },
        evidenceFilename: {
            flex: 1,
            fontSize: 13,
            color: colors.text,
        },
    });
}
