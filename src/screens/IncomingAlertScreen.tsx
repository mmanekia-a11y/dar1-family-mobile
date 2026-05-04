import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    Vibration,
    Alert,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Incident, IncidentCategory, TimelineEntry } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { getCurrentTimestamp } from '../utils/storage';
import { getSimulatedAIResponse } from '../utils/hardcodedAI';
import { respondToDispatch, assignIncident, updateIncidentStatus } from '../utils/incidentApi';
import { useTheme } from '../contexts/ThemeContext';
import { logAlertAccepted, logAlertDeclined } from '../utils/analytics';

type RootStackParamList = {
    ResponderDashboard: undefined;
    IncomingAlert: {
        incident: Incident;
    };
    Timeline: {
        category: IncidentCategory;
        incidentId: string;
        initialTimeline: TimelineEntry[];
    };
};

type Props = NativeStackScreenProps<RootStackParamList, 'IncomingAlert'>;

export default function IncomingAlertScreen({ route, navigation }: Props) {
    const { incident } = route.params;
    const { authState, updateStatus } = useAuth();
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const borderAnim = useRef(new Animated.Value(0)).current;
    const slideUpAnim = useRef(new Animated.Value(50)).current;
    const fadeAnim = useRef(new Animated.Value(0)).current;
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const categoryColor =
        incident.category === 'MEDICAL' ? '#ef4444' :
            incident.category === 'FIRE' ? '#f97316' : '#3b82f6';

    const categoryIcon =
        incident.category === 'MEDICAL' ? 'medical-services' :
            incident.category === 'FIRE' ? 'local-fire-department' : 'security';

    useEffect(() => {
        // Vibrate on mount
        Vibration.vibrate([0, 500, 200, 500, 200, 500]);

        // Pulse animation
        Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1.08, duration: 600, useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
            ]),
        ).start();

        // Border glow animation
        Animated.loop(
            Animated.sequence([
                Animated.timing(borderAnim, { toValue: 1, duration: 800, useNativeDriver: false }),
                Animated.timing(borderAnim, { toValue: 0, duration: 800, useNativeDriver: false }),
            ]),
        ).start();

        // Slide up content
        Animated.parallel([
            Animated.timing(slideUpAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
            Animated.timing(fadeAnim, { toValue: 1, duration: 500, useNativeDriver: true }),
        ]).start();

        return () => {
            Vibration.cancel();
        };
    }, []);

    const handleAccept = useCallback(() => {
        Vibration.cancel();
        Alert.prompt(
            'ETA',
            'How many minutes until you arrive?',
            [
                { text: 'Skip', style: 'cancel', onPress: () => doAccept(undefined) },
                { text: 'Confirm', onPress: (value: string | undefined) => doAccept(value ? parseInt(value, 10) * 60 : undefined) },
            ],
            'plain-text',
            '',
            'numeric',
        );
    }, [incident, navigation, updateStatus]);

    const doAccept = useCallback(async (etaSeconds?: number) => {
        logAlertAccepted({ incident_id: incident.id });
        const userId = authState.responderProfile?.id;
        if (userId) {
            respondToDispatch(incident.id, userId, 'accepted', etaSeconds).catch(console.error);
        }
        assignIncident(incident.id).catch(console.error);
        updateIncidentStatus(incident.id, 'ACTIVE').catch(console.error);
        await updateStatus('ON_SCENE');

        const aiResponse = getSimulatedAIResponse(incident.category!);
        const initialTimeline: TimelineEntry[] = [
            {
                id: `report-${Date.now()}`,
                type: 'USER_UPDATE',
                badge: 'TEXT',
                timestamp: getCurrentTimestamp(),
                content: incident.reporterDescription,
            },
            {
                id: `ai-action-${Date.now() + 1}`,
                type: 'AI_ACTION',
                badge: 'ACTION',
                timestamp: getCurrentTimestamp(),
                content: aiResponse.actions[0],
            },
        ];

        navigation.reset({
            index: 0,
            routes: [
                { name: 'ResponderDashboard' },
                {
                    name: 'Timeline',
                    params: {
                        category: incident.category,
                        incidentId: incident.id,
                        initialTimeline,
                    },
                },
            ],
        });
    }, [incident, navigation, updateStatus, authState]);

    const handleDecline = useCallback(() => {
        logAlertDeclined({ incident_id: incident.id });
        Vibration.cancel();
        const userId = authState.responderProfile?.id;
        if (userId) {
            respondToDispatch(incident.id, userId, 'rejected').catch(console.error);
        }
        navigation.goBack();
    }, [navigation, incident, authState]);

    const borderOpacity = borderAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [0.3, 0.8],
    });

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* Pulsing border overlay */}
            <Animated.View
                style={[
                    styles.borderOverlay,
                    {
                        borderColor: categoryColor,
                        opacity: borderOpacity,
                    },
                ]}
            />

            {/* Content */}
            <Animated.View
                style={[
                    styles.content,
                    {
                        transform: [{ translateY: slideUpAnim }],
                        opacity: fadeAnim,
                    },
                ]}>
                {/* Alert Badge */}
                <Text style={styles.alertLabel}>INCOMING EMERGENCY</Text>

                {/* Category Icon */}
                <Animated.View
                    style={[
                        styles.iconContainer,
                        {
                            backgroundColor: categoryColor,
                            transform: [{ scale: pulseAnim }],
                        },
                    ]}>
                    <Icon name={categoryIcon} size={48} color="#fff" />
                </Animated.View>

                {/* Category */}
                <Text style={[styles.categoryText, { color: categoryColor }]}>
                    {incident.category}
                </Text>

                {/* Details Card */}
                <View style={styles.detailsCard}>
                    <View style={styles.detailRow}>
                        <Icon name="description" size={18} color={colors.textSecondary} />
                        <Text style={styles.detailText}>{incident.reporterDescription}</Text>
                    </View>
                    {incident.location?.address && (
                        <View style={styles.detailRow}>
                            <Icon name="location-on" size={18} color={colors.textSecondary} />
                            <Text style={styles.detailText}>{incident.location.address}</Text>
                        </View>
                    )}
                    <View style={styles.detailRow}>
                        <Icon name="access-time" size={18} color={colors.textSecondary} />
                        <Text style={styles.detailText}>Reported just now</Text>
                    </View>
                </View>

                {/* Incident ID */}
                <Text style={styles.incidentId}>#{incident.id}</Text>
            </Animated.View>

            {/* Action Buttons */}
            <View style={styles.actions}>
                <TouchableOpacity
                    style={[styles.actionButton, styles.declineButton]}
                    onPress={handleDecline}
                    activeOpacity={0.8}>
                    <Icon name="close" size={28} color="#fff" />
                    <Text style={styles.actionText}>DECLINE</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={[styles.actionButton, styles.acceptButton]}
                    onPress={handleAccept}
                    activeOpacity={0.8}>
                    <Icon name="check" size={28} color="#fff" />
                    <Text style={styles.actionText}>ACCEPT</Text>
                </TouchableOpacity>
            </View>
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        borderOverlay: {
            ...StyleSheet.absoluteFillObject,
            borderWidth: 4,
            borderRadius: 0,
            zIndex: 10,
            pointerEvents: 'none',
        },
        content: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 32,
        },
        alertLabel: {
            fontSize: 13,
            fontWeight: '800',
            color: '#f59e0b',
            letterSpacing: 3,
            marginBottom: 32,
        },
        iconContainer: {
            width: 100,
            height: 100,
            borderRadius: 50,
            alignItems: 'center',
            justifyContent: 'center',
            marginBottom: 24,
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.5,
            shadowRadius: 20,
            elevation: 15,
        },
        categoryText: {
            fontSize: 28,
            fontWeight: '800',
            letterSpacing: 2,
            marginBottom: 28,
        },
        detailsCard: {
            width: '100%',
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 20,
            gap: 16,
        },
        detailRow: {
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 12,
        },
        detailText: {
            flex: 1,
            fontSize: 14,
            color: colors.text,
            lineHeight: 20,
        },
        incidentId: {
            fontSize: 11,
            color: colors.textMuted,
            fontFamily: 'monospace',
            marginTop: 16,
        },
        actions: {
            flexDirection: 'row',
            paddingHorizontal: 20,
            paddingBottom: 40,
            gap: 16,
        },
        actionButton: {
            flex: 1,
            paddingVertical: 20,
            borderRadius: 16,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
        },
        declineButton: {
            backgroundColor: '#ef4444',
        },
        acceptButton: {
            backgroundColor: '#10b981',
        },
        actionText: {
            fontSize: 14,
            fontWeight: '800',
            color: '#fff',
            letterSpacing: 1,
        },
    });
}
