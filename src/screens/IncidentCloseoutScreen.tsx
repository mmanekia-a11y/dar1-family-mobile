import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    TextInput,
    Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IncidentCategory, ResolutionType } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { updateIncidentStatus } from '../utils/incidentApi';
import { saveActiveIncidentScreen, clearActiveIncidentScreen } from '../utils/storage';
import { logIncidentClosed } from '../utils/analytics';
import { useTheme } from '../contexts/ThemeContext';
import FeedbackButton from '../components/FeedbackButton';

type RootStackParamList = {
    ResponderDashboard: undefined;
    IncidentCloseout: {
        incidentId: string;
        category: IncidentCategory;
    };
};

type Props = NativeStackScreenProps<RootStackParamList, 'IncidentCloseout'>;

const RESOLUTION_OPTIONS: { type: ResolutionType; label: string; icon: string; color: string }[] = [
    { type: 'RESOLVED', label: 'Resolved', icon: 'check-circle', color: '#10b981' },
    { type: 'HANDED_OFF', label: 'Handed Off', icon: 'swap-horiz', color: '#3b82f6' },
    { type: 'FALSE_ALARM', label: 'False Alarm', icon: 'cancel', color: '#f59e0b' },
    { type: 'ESCALATED', label: 'Escalated', icon: 'trending-up', color: '#ef4444' },
];

export default function IncidentCloseoutScreen({ route, navigation }: Props) {
    const { incidentId, category } = route.params;
    const { updateStatus } = useAuth();
    const [resolution, setResolution] = useState<ResolutionType | null>(null);
    const [notes, setNotes] = useState('');
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    // Persist current screen so the app can resume here after a crash or battery death
    useEffect(() => {
        saveActiveIncidentScreen({
            screen: 'IncidentCloseout',
            params: { incidentId, incidentNumber: incidentId, category },
        });
    }, [incidentId, category]);

    const categoryColor =
        category === 'MEDICAL' ? '#ef4444' :
            category === 'FIRE' ? '#f97316' : '#3b82f6';

    const handleClose = useCallback(async () => {
        if (!resolution) {
            Alert.alert('Required', 'Please select a resolution type.');
            return;
        }

        // Update incident status on the backend
        await updateIncidentStatus(incidentId, 'RESOLVED', resolution, notes);
        logIncidentClosed({ incident_id: incidentId, category: category ?? 'unknown' });

        // Reset responder status back to available
        await updateStatus('AVAILABLE');

        Alert.alert(
            'Incident Closed',
            `Incident #${incidentId} has been closed as "${resolution.replace('_', ' ')}".`,
            [
                {
                    text: 'OK',
                    onPress: () => {
                        clearActiveIncidentScreen();
                        navigation.reset({
                            index: 0,
                            routes: [{ name: 'ResponderDashboard' }],
                        });
                    },
                },
            ],
        );
    }, [resolution, notes, incidentId, navigation, updateStatus]);

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Header */}
            <View style={[styles.header, { borderBottomColor: categoryColor }]}>
                <TouchableOpacity onPress={() => navigation.goBack()}>
                    <Icon name="arrow-back-ios" size={24} color={colors.text} />
                </TouchableOpacity>
                <View style={styles.headerCenter}>
                    <Text style={styles.headerTitle}>CLOSE INCIDENT</Text>
                    <Text style={styles.incidentId}>#{incidentId}</Text>
                </View>
                <FeedbackButton screenName="IncidentCloseout" />
            </View>

            <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
                {/* Resolution Type */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>RESOLUTION TYPE</Text>
                    <Text style={styles.sectionSubtitle}>How was this incident resolved?</Text>

                    <View style={styles.resolutionGrid}>
                        {RESOLUTION_OPTIONS.map((option) => (
                            <TouchableOpacity
                                key={option.type}
                                style={[
                                    styles.resolutionCard,
                                    resolution === option.type && {
                                        borderColor: option.color,
                                        backgroundColor: `${option.color}11`,
                                    },
                                ]}
                                onPress={() => setResolution(option.type)}>
                                <View style={[
                                    styles.resolutionIcon,
                                    { backgroundColor: `${option.color}22` },
                                    resolution === option.type && { backgroundColor: `${option.color}33` },
                                ]}>
                                    <Icon name={option.icon} size={24} color={option.color} />
                                </View>
                                <Text style={[
                                    styles.resolutionLabel,
                                    resolution === option.type && { color: option.color },
                                ]}>
                                    {option.label}
                                </Text>
                                {resolution === option.type && (
                                    <View style={[styles.checkmark, { backgroundColor: option.color }]}>
                                        <Icon name="check" size={14} color="#fff" />
                                    </View>
                                )}
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>

                {/* Notes */}
                <View style={styles.section}>
                    <Text style={styles.sectionTitle}>NOTES</Text>
                    <Text style={styles.sectionSubtitle}>Add any relevant details about the resolution</Text>

                    <TextInput
                        style={styles.notesInput}
                        placeholder="Describe what happened, actions taken, follow-up needed..."
                        placeholderTextColor="#475569"
                        multiline
                        numberOfLines={6}
                        textAlignVertical="top"
                        value={notes}
                        onChangeText={setNotes}
                    />
                </View>

                {/* Close Button */}
                <TouchableOpacity
                    style={[
                        styles.closeButton,
                        !resolution && styles.closeButtonDisabled,
                    ]}
                    onPress={handleClose}
                    disabled={!resolution}>
                    <Icon name="assignment-turned-in" size={20} color="#fff" />
                    <Text style={styles.closeButtonText}>CLOSE INCIDENT</Text>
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
    },
    section: {
        padding: 20,
        paddingBottom: 8,
    },
    sectionTitle: {
        fontSize: 11,
        fontWeight: '800',
        color: colors.textMuted,
        letterSpacing: 1,
        marginBottom: 4,
    },
    sectionSubtitle: {
        fontSize: 13,
        color: colors.textSecondary,
        marginBottom: 16,
    },
    resolutionGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 12,
    },
    resolutionCard: {
        width: '47%',
        backgroundColor: colors.bgCard,
        borderRadius: 14,
        padding: 16,
        alignItems: 'center',
        borderWidth: 2,
        borderColor: 'transparent',
        position: 'relative',
    },
    resolutionIcon: {
        width: 48,
        height: 48,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 10,
    },
    resolutionLabel: {
        fontSize: 13,
        fontWeight: '700',
        color: colors.text,
    },
    checkmark: {
        position: 'absolute',
        top: 8,
        right: 8,
        width: 22,
        height: 22,
        borderRadius: 11,
        alignItems: 'center',
        justifyContent: 'center',
    },
    notesInput: {
        backgroundColor: colors.bgCard,
        borderRadius: 14,
        padding: 16,
        color: colors.text,
        fontSize: 14,
        lineHeight: 22,
        minHeight: 140,
        borderWidth: 1,
        borderColor: colors.borderSubtle,
    },
    closeButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#10b981',
        marginHorizontal: 20,
        marginTop: 12,
        paddingVertical: 16,
        borderRadius: 14,
        gap: 8,
    },
    closeButtonDisabled: {
        backgroundColor: colors.bgSecondary,
        opacity: 0.6,
    },
    closeButtonText: {
        fontSize: 15,
        fontWeight: '800',
        color: '#fff',
        letterSpacing: 1,
    },
});
}
