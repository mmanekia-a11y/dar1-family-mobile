import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    Animated,
    ActivityIndicator,
    Alert,
    Vibration,
    ScrollView,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { useTheme } from '../contexts/ThemeContext';
import Voice from '@react-native-voice/voice';
import { safeVoiceStart, safeVoiceStop } from '../utils/voiceMutex';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { IncidentCategory, TimelineEntry } from '../types';
import { getSimulatedAIResponse } from '../utils/hardcodedAI';
import { generateIncidentId, getCurrentTimestamp } from '../utils/storage';
import SwipeToCall911 from '../components/SwipeToCall911';
import TextInputModal from '../components/TextInputModal';
import { useAuth } from '../contexts/AuthContext';
import { createIncident, fetchActiveIncidents } from '../utils/incidentApi';
import { useWatchBridge } from '../utils/useWatchBridge';
import { EmergencyIntentEmitter } from '../modules/EmergencyIntentModule';

type RootStackParamList = {
    Idle: undefined;
    Timeline: {
        category: IncidentCategory;
        incidentId: string;
        incidentNumber: string;
        initialTimeline: TimelineEntry[];
    };
    Settings: undefined;
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Idle'>;
};

export default function IdleScreen({ navigation }: Props) {
    const { authState } = useAuth();
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);
    const [recording, setRecording] = useState(false);
    const [processing, setProcessing] = useState(false);
    const [textModalVisible, setTextModalVisible] = useState(false);
    const [transcription, setTranscription] = useState(''); // Real-time transcription
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const recordingTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const [processingStep, setProcessingStep] = useState(0);
    const [activeIncidents, setActiveIncidents] = useState<any[]>([]);
    const [fetchingIncidents, setFetchingIncidents] = useState(false);

    // Hold-to-activate state
    const [holdingCategory, setHoldingCategory] = useState<IncidentCategory | null>(null);
    const holdProgress = useRef(new Animated.Value(0)).current;
    const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    // SOS state
    const [sosCountdown, setSosCountdown] = useState<number | null>(null);
    const sosTimer = useRef<ReturnType<typeof setInterval> | null>(null);


    // Setup Voice recognition listeners
    useEffect(() => {
        Voice.onSpeechStart = () => {
            console.log('Speech started');
        };

        Voice.onSpeechResults = (e) => {
            if (e.value && e.value.length > 0) {
                setTranscription(e.value[0]);
            }
        };

        Voice.onSpeechPartialResults = (e) => {
            if (e.value && e.value.length > 0) {
                setTranscription(e.value[0]);
            }
        };

        Voice.onSpeechError = (e) => {
            console.error('Speech error:', e);
            Alert.alert('Speech Recognition Error', 'Unable to recognize speech. Please try again.');
        };
        return () => {
            safeVoiceStop().then(() => Voice.removeAllListeners()).catch(() => {});
        };
    }, []);

    // Fetch active incidents if responder
    useEffect(() => {
        let interval: ReturnType<typeof setInterval>;
        if (authState.role === 'RESPONDER') {
            const loadIncidents = async () => {
                setFetchingIncidents(true);
                try {
                    const incidents = await fetchActiveIncidents();
                    setActiveIncidents(incidents);
                } catch (e) {
                    console.error("Error polling incidents:", e);
                } finally {
                    setFetchingIncidents(false);
                }
            };
            loadIncidents();
            interval = setInterval(loadIncidents, 5000); // Check every 5s
        }
        return () => {
            if (interval) clearInterval(interval);
        };
    }, [authState.role]);

    // Auto-navigate when category is selected
    const handleCategorySelect = useCallback(
        async (category: IncidentCategory) => {
            Vibration.vibrate(80); // Haptic feedback on category select
            setProcessing(true);
            setProcessingStep(0);

            // Animate through processing steps
            const stepTimer = setInterval(() => {
                setProcessingStep(prev => Math.min(prev + 1, 2));
            }, 800);
            const { id: incidentId, incident_number: incidentNumber } = await createIncident({
                emergency_type: category === 'MEDICAL' ? 'medical' : category === 'SECURITY' ? 'workplace_violence' : 'other',
                trigger_source: 'ui_button',
            });
            try {
                const aiResponse = getSimulatedAIResponse(category, authState.role as 'INITIATOR' | 'RESPONDER');

                const initialTimeline: TimelineEntry[] = [
                    {
                        id: `ai-action-${Date.now()}`,
                        type: 'AI_ACTION',
                        badge: 'ACTION',
                        timestamp: getCurrentTimestamp(),
                        content: aiResponse.actions[0],
                    },
                ];

                clearInterval(stepTimer);
                setProcessing(false);
                setProcessingStep(0);

                navigation.navigate('Timeline', {
                    category,
                    incidentId,
                    incidentNumber,
                    initialTimeline,
                });
            } catch (error) {
                console.error("Error creating manual incident:", error);

                clearInterval(stepTimer);
                setProcessing(false);
                setProcessingStep(0);
                Alert.alert("Error", "Could not create incident");
            }
        },
        [navigation, authState.role]
    );

    // Hold-to-activate handlers (2 second hold)
    const handleCategoryPressIn = useCallback((category: IncidentCategory) => {
        setHoldingCategory(category);
        Vibration.vibrate(40); // Light haptic on press start
        holdProgress.setValue(0);
        Animated.timing(holdProgress, {
            toValue: 1,
            duration: 2000,
            useNativeDriver: false,
        }).start();
        holdTimer.current = setTimeout(() => {
            Vibration.vibrate([0, 100, 50, 100]); // Strong haptic on confirmation
            setHoldingCategory(null);
            holdProgress.setValue(0);
            handleCategorySelect(category);
        }, 2000);
    }, [handleCategorySelect, holdProgress]);

    const handleCategoryPressOut = useCallback(() => {
        setHoldingCategory(null);
        holdProgress.stopAnimation();
        holdProgress.setValue(0);
        if (holdTimer.current) {
            clearTimeout(holdTimer.current);
            holdTimer.current = null;
        }
    }, [holdProgress]);

    // SOS Button handler — 5 second countdown, then navigate without pre-selected category
    const handleSOSActivate = useCallback(async () => {
        Vibration.vibrate(80);
        setProcessing(true);
        setProcessingStep(0);
        const stepTimer = setInterval(() => setProcessingStep(prev => Math.min(prev + 1, 2)), 800);
        try {
            const { id: incidentId, incident_number: incidentNumber } = await createIncident({
                emergency_type: 'generic',
                trigger_source: 'ui_button',
            });
            clearInterval(stepTimer);
            setProcessing(false);
            setProcessingStep(0);
            navigation.navigate('Timeline', {
                category: null,
                incidentId,
                incidentNumber,
                initialTimeline: [],
            });
        } catch (error) {
            console.error('Error creating SOS incident:', error);
            clearInterval(stepTimer);
            setProcessing(false);
            setProcessingStep(0);
            Alert.alert('Error', 'Could not create incident');
        }
    }, [navigation]);

    const handleSOSPress = useCallback(() => {
        if (sosCountdown !== null) {
            // Cancel SOS
            if (sosTimer.current) clearInterval(sosTimer.current);
            setSosCountdown(null);
            return;
        }
        Vibration.vibrate([0, 200, 100, 200]);
        let count = 5;
        setSosCountdown(count);
        sosTimer.current = setInterval(() => {
            count -= 1;
            if (count <= 0) {
                if (sosTimer.current) clearInterval(sosTimer.current);
                setSosCountdown(null);
                handleSOSActivate();
            } else {
                setSosCountdown(count);
            }
        }, 1000);
    }, [sosCountdown, handleSOSActivate]);

    // Apple Watch — SOS (via Siri/Watch intent) and Urgent Help both trigger the SOS flow
    useEffect(() => {
        if (!EmergencyIntentEmitter) return;
        const sub = EmergencyIntentEmitter.addListener('onSOSTriggered', handleSOSActivate);
        return () => sub.remove();
    }, [handleSOSActivate]);

    // Cancel a pending SOS countdown triggered from the watch ("False Alarm" button).
    // If the countdown isn't running this is a no-op — active incidents must be
    // cancelled from the Timeline/EmergencyActive screen using workerCloseIncident.
    const handleWatchCancelSOS = useCallback(() => {
        if (sosTimer.current) clearInterval(sosTimer.current);
        setSosCountdown(null);
    }, []);

    useWatchBridge({ onUrgentHelp: handleSOSActivate, onCancelSOS: handleWatchCancelSOS });

    // Start pulsing animation
    const startPulseAnimation = () => {
        Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, {
                    toValue: 1.1,
                    duration: 800,
                    useNativeDriver: true,
                }),
                Animated.timing(pulseAnim, {
                    toValue: 1,
                    duration: 800,
                    useNativeDriver: true,
                }),
            ])
        ).start();
    };

    // Stop pulsing animation
    const stopPulseAnimation = () => {
        pulseAnim.stopAnimation();
        pulseAnim.setValue(1);
    };

    // Handle voice recording start
    const handleVoicePressIn = async () => {
        setRecording(true);
        setRecordingDuration(0);
        setTranscription(''); // Clear previous transcription
        Vibration.vibrate(40); // Haptic feedback on record start
        startPulseAnimation();

        // Start recording duration timer
        recordingTimer.current = setInterval(() => {
            setRecordingDuration((prev) => prev + 1);
        }, 1000);

        // Start actual speech recognition
        try {
            await safeVoiceStart('en-US');
        } catch (error) {
            console.error('Error starting speech recognition:', error);
            Alert.alert('Error', 'Failed to start speech recognition');
            setRecording(false);
            stopPulseAnimation();
            if (recordingTimer.current) {
                clearInterval(recordingTimer.current);
            }
        }
    };

    // Handle voice recording stop
    const handleVoicePressOut = async () => {
        setRecording(false);
        stopPulseAnimation();

        // Stop timers
        if (recordingTimer.current) {
            clearInterval(recordingTimer.current);
        }

        // Stop speech recognition
        try {
            await safeVoiceStop();
        } catch (error) {
            console.error('Error stopping speech recognition:', error);
        }

        // Only process if recorded for at least 1 second
        if (recordingDuration < 1) {
            setRecordingDuration(0);
            setTranscription('');
            return;
        }

        // If no transcription, notify user
        if (!transcription || transcription.trim().length === 0) {
            Alert.alert(
                'No Speech Detected',
                'We couldn\'t detect any speech. Please try again and speak clearly.',
                [{ text: 'OK', onPress: () => setTranscription('') }]
            );
            setRecordingDuration(0);
            return;
        }

        setProcessing(true);

        // Analyze the transcription to determine category
        setTimeout(async () => {
            try {
                const finalTranscription = transcription.trim();

                // Simple keyword-based category determination
                const determineCategory = (t: string): IncidentCategory => {
                    const lower = t.toLowerCase();
                    if (lower.includes('fire') || lower.includes('smoke') || lower.includes('burn')) return 'FIRE';
                    if (lower.includes('gun') || lower.includes('shoot') || lower.includes('intruder') || lower.includes('security')) return 'SECURITY';
                    return 'MEDICAL';
                };

                const category = determineCategory(finalTranscription);

                const { id: incidentId, incident_number: incidentNumber } = await createIncident({
                    emergency_type: category === 'MEDICAL' ? 'medical' : category === 'SECURITY' ? 'workplace_violence' : 'other',
                    trigger_source: 'voice',
                });
                const aiResponse = getSimulatedAIResponse(category, authState.role as 'INITIATOR' | 'RESPONDER');

                const initialTimeline: TimelineEntry[] = [
                    {
                        id: `voice-report-${Date.now()}`,
                        type: 'USER_UPDATE',
                        badge: 'VOICE',
                        timestamp: getCurrentTimestamp(),
                        content: finalTranscription,
                    },
                    {
                        id: `ai-action-${Date.now()}`,
                        type: 'AI_ACTION',
                        badge: 'ACTION',
                        timestamp: getCurrentTimestamp(),
                        content: aiResponse.actions[0],
                    },
                ];

                setProcessing(false);
                setRecordingDuration(0);
                setTranscription('');

                navigation.navigate('Timeline', {
                    category: category,
                    incidentId,
                    initialTimeline,
                    incidentNumber,
                });
            } catch (error) {
                console.error('Error processing transcription:', error);
                setProcessing(false);
                setTranscription('');
                Alert.alert('Error', 'Failed to process your emergency report. Please try again.');
            }
        }, 500);
    };

    // Handle text input submission
    const handleTextSubmit = async (text: string) => {
        setTextModalVisible(false);
        setProcessing(true);

        try {
            // Simple keyword-based category determination
            const determineCategory = (t: string): IncidentCategory => {
                const lower = t.toLowerCase();
                if (lower.includes('fire') || lower.includes('smoke') || lower.includes('burn')) return 'FIRE';
                if (lower.includes('gun') || lower.includes('shoot') || lower.includes('intruder') || lower.includes('security')) return 'SECURITY';
                return 'MEDICAL';
            };

            const category = determineCategory(text);

            const { id: incidentId, incident_number: incidentNumber } = await createIncident({
                emergency_type: category === 'MEDICAL' ? 'medical' : category === 'SECURITY' ? 'workplace_violence' : 'other',
                trigger_source: 'ui_button',
            });
            const aiResponse = getSimulatedAIResponse(category, authState.role as 'INITIATOR' | 'RESPONDER');

            const initialTimeline: TimelineEntry[] = [
                {
                    id: `text-report-${Date.now()}`,
                    type: 'USER_UPDATE',
                    badge: 'TEXT',
                    timestamp: getCurrentTimestamp(),
                    content: text,
                },
                {
                    id: `ai-action-${Date.now()}`,
                    type: 'AI_ACTION',
                    badge: 'ACTION',
                    timestamp: getCurrentTimestamp(),
                    content: aiResponse.actions[0],
                },
            ];

            setProcessing(false);

            navigation.navigate('Timeline', {
                category: category,
                incidentId,
                initialTimeline,
                incidentNumber,
            });
        } catch (error) {
            console.error('Error processing text:', error);
            setProcessing(false);
        }
    };

    if (processing) {
        const steps = [
            { label: 'Analyzing emergency details...', icon: 'psychology' },
            { label: 'Categorizing incident type...', icon: 'category' },
            { label: 'Dispatching AI response...', icon: 'rocket-launch' },
        ];

        return (
            <View style={styles.processingContainer}>
                <StatusBar barStyle={colors.statusBar} />
                <View style={styles.processingIcon}>
                    <ActivityIndicator size="large" color={colors.accent} />
                </View>
                <View style={styles.processingSteps}>
                    {steps.map((step, i) => (
                        <View key={i} style={styles.processingStepRow}>
                            <Icon
                                name={i <= processingStep ? 'check-circle' : 'radio-button-unchecked'}
                                size={18}
                                color={i <= processingStep ? '#10b981' : colors.textDisabled}
                            />
                            <Text style={[
                                styles.processingStepText,
                                i <= processingStep && styles.processingStepActive,
                                i < processingStep && styles.processingStepDone,
                            ]}>
                                {step.label}
                            </Text>
                        </View>
                    ))}
                </View>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.settingsButton}
                    onPress={() => navigation.navigate('Settings')}>
                    <Icon name="settings" size={24} color={colors.textMuted} />
                </TouchableOpacity>
                <View style={authState.role === 'RESPONDER' ? styles.responderDetails : styles.aiStatus}>
                    {authState.role === 'RESPONDER' ? (
                        <>
                            <View style={[styles.statusDot, { backgroundColor: colors.accentGreen }]} />
                            <Text style={styles.responderText}>AVAILABLE • {authState.responderProfile?.name || 'Unit Alpha'}</Text>
                        </>
                    ) : (
                        <>
                            <View style={styles.aiDot} />
                            <Text style={styles.aiText}>AI ORCHESTRATION ACTIVE</Text>
                        </>
                    )}
                </View>
            </View>

            <View style={styles.content}>
                {authState.role === 'RESPONDER' && (
                    <View style={styles.activeIncidentsCard}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                            <Text style={styles.cardTitle}>ACTIVE INCIDENTS</Text>
                            {fetchingIncidents && <ActivityIndicator size="small" color="#10b981" />}
                        </View>

                        {activeIncidents.length === 0 ? (
                            <View style={styles.noIncidents}>
                                <Icon name="check-circle" size={48} color="#10b98122" />
                                <Text style={styles.noIncidentsText}>No active emergencies in your area</Text>
                            </View>
                        ) : (
                            <ScrollView style={{ flex: 1, marginBottom: 12 }} contentContainerStyle={{ gap: 12 }} showsVerticalScrollIndicator={false}>
                                {activeIncidents.map((incident) => (
                                    <TouchableOpacity
                                        key={incident.id}
                                        style={styles.incidentRow}
                                        onPress={() => {
                                            navigation.navigate('Timeline', {
                                                category: incident.category,
                                                incidentId: incident.id,
                                                incidentNumber: incident.incident_number,
                                                initialTimeline: []
                                            });
                                        }}
                                    >
                                        <View style={[styles.incidentIconBadge, { backgroundColor: incident.category === 'MEDICAL' ? '#ef444422' : incident.category === 'FIRE' ? '#f9731622' : '#3b82f622' }]}>
                                            <Icon name={incident.category === 'MEDICAL' ? 'medical-services' : incident.category === 'FIRE' ? 'local-fire-department' : 'security'} size={24} color={incident.category === 'MEDICAL' ? '#ef4444' : incident.category === 'FIRE' ? '#f97316' : '#3b82f6'} />
                                        </View>
                                        <View style={{ flex: 1, marginLeft: 12 }}>
                                            <Text style={styles.incidentRowCategory}>{incident.category}</Text>
                                            <Text style={styles.incidentRowDesc} numberOfLines={1}>{incident.description}</Text>
                                        </View>
                                        <Icon name="chevron-right" size={24} color={colors.textMuted} />
                                    </TouchableOpacity>
                                ))}
                            </ScrollView>
                        )}
                        {/* Simulation Button for Dev */}
                        <TouchableOpacity
                            style={{ padding: 12, backgroundColor: 'rgba(59, 130, 246, 0.1)', borderWidth: 1, borderColor: '#3b82f6', borderRadius: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}
                            onPress={() => navigation.navigate('Timeline', { category: 'MEDICAL', incidentId: `SIM-${Date.now()}`, initialTimeline: [], incidentNumber: `SIM-${Date.now()}` })}>
                            <Icon name="bug-report" size={16} color="#3b82f6" style={{ marginRight: 8 }} />
                            <Text style={{ color: '#3b82f6', fontSize: 12, fontWeight: 'bold' }}>SIMULATE CALL (DEV)</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {/* Initiator View Titles */}
                {authState.role !== 'RESPONDER' && (
                    <>
                        <Text style={styles.question}>What is the emergency?</Text>
                        <Text style={styles.subtitle}>Hold a category for 2 seconds, or press SOS</Text>
                    </>
                )}

                {/* Initiator Controls */}
                {authState.role !== 'RESPONDER' && (
                    <>
                        {/* Category Buttons — Hold for 2 seconds to activate */}
                        <View style={styles.categoriesContainer}>
                            {(['MEDICAL', 'FIRE', 'SECURITY'] as const).map((cat) => {
                                const iconName = cat === 'MEDICAL' ? 'medical-services' : cat === 'FIRE' ? 'local-fire-department' : 'security';
                                const btnStyle = cat === 'MEDICAL' ? styles.medicalButton : cat === 'FIRE' ? styles.fireButton : styles.securityButton;
                                return (
                                    <TouchableOpacity
                                        key={cat}
                                        style={[styles.categoryButton, btnStyle]}
                                        onPressIn={() => handleCategoryPressIn(cat)}
                                        onPressOut={handleCategoryPressOut}
                                        activeOpacity={0.8}>
                                        {/* Fill overlay for hold progress */}
                                        {holdingCategory === cat && (
                                            <Animated.View style={[
                                                styles.holdOverlay,
                                                {
                                                    opacity: holdProgress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.4] }),
                                                    transform: [{ scale: holdProgress.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) }],
                                                },
                                            ]} />
                                        )}
                                        <Icon name={iconName} size={32} color="#fff" />
                                        <Text style={styles.categoryText}>{cat}</Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                        <Text style={styles.holdHint}>Hold for 2 seconds to activate</Text>

                        {/* SOS Button */}
                        <TouchableOpacity
                            style={[
                                styles.sosButton,
                                sosCountdown !== null && styles.sosButtonActive,
                            ]}
                            onPress={handleSOSPress}
                            activeOpacity={0.8}>
                            <Icon
                                name={sosCountdown !== null ? 'close' : 'warning'}
                                size={40}
                                color="#fff"
                            />
                            <Text style={styles.sosText}>
                                {sosCountdown !== null ? `CANCEL (${sosCountdown}s)` : 'SOS'}
                            </Text>
                        </TouchableOpacity>
                        <Text style={styles.voiceText}>
                            {sosCountdown !== null ? 'Sending silent alert...' : 'Tap to send silent panic alert'}
                        </Text>

                        {/* Real-time Transcription Display */}
                        {(recording || transcription) && (
                            <View style={styles.transcriptionContainer}>
                                <Text style={styles.transcriptionText}>
                                    {transcription || 'Listening...'}
                                </Text>
                            </View>
                        )}

                        {/* Secondary Actions: Voice + Text */}
                        <View style={styles.secondaryActions}>
                            <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                                <TouchableOpacity
                                    style={[
                                        styles.secondaryButton,
                                        recording && styles.secondaryButtonActive,
                                    ]}
                                    onPressIn={handleVoicePressIn}
                                    onPressOut={handleVoicePressOut}
                                    activeOpacity={0.8}>
                                    <Icon name="mic" size={24} color={recording ? '#fff' : colors.textMuted} />
                                    <Text style={[styles.secondaryButtonText, recording && { color: '#fff' }]}>
                                        {recording ? `${recordingDuration}s` : 'Voice'}
                                    </Text>
                                </TouchableOpacity>
                            </Animated.View>
                            <TouchableOpacity
                                style={styles.secondaryButton}
                                onPress={() => setTextModalVisible(true)}>
                                <Icon name="keyboard" size={24} color={colors.textMuted} />
                                <Text style={styles.secondaryButtonText}>Type</Text>
                            </TouchableOpacity>
                        </View>

                        {/* Swipe to Call 911 */}
                        <View style={styles.swipeContainer}>
                            <SwipeToCall911 />
                        </View>
                    </>
                )}
            </View>

            {/* Text Input Modal */}
            <TextInputModal
                visible={textModalVisible}
                onClose={() => setTextModalVisible(false)}
                onSubmit={handleTextSubmit}
            />
        </View>
    );
}

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
        },
        processingContainer: {
            flex: 1,
            backgroundColor: colors.bgTertiary,
            alignItems: 'center',
            justifyContent: 'center',
        },
        processingText: {
            marginTop: 16,
            fontSize: 16,
            color: colors.textSecondary,
        },
        processingIcon: {
            marginBottom: 32,
        },
        processingSteps: {
            gap: 16,
            paddingHorizontal: 40,
        },
        processingStepRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
        },
        processingStepText: {
            fontSize: 15,
            color: colors.textDisabled,
        },
        processingStepActive: {
            color: colors.textSecondary,
        },
        processingStepDone: {
            color: colors.accentGreen,
        },
        header: {
            paddingTop: 60,
            paddingHorizontal: 20,
            paddingBottom: 20,
            borderBottomWidth: 1,
            borderBottomColor: colors.border,
        },
        settingsButton: {
            position: 'absolute',
            top: 60,
            right: 20,
            padding: 4,
            zIndex: 10,
        },
        aiStatus: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
        },
        aiDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: colors.accent,
            marginRight: 6,
        },
        aiText: {
            fontSize: 10,
            color: colors.accent,
            fontWeight: '700',
        },
        content: {
            flex: 1,
            paddingHorizontal: 20,
            paddingTop: 40,
        },
        question: {
            fontSize: 28,
            fontWeight: 'bold',
            color: colors.text,
            textAlign: 'center',
            marginBottom: 8,
        },
        subtitle: {
            fontSize: 14,
            color: colors.textSecondary,
            textAlign: 'center',
            marginBottom: 40,
        },
        activeIncidentsCard: {
            flex: 1,
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            padding: 20,
            marginBottom: 30,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        cardTitle: {
            color: colors.textSecondary,
            fontSize: 12,
            fontWeight: 'bold',
            letterSpacing: 1,
        },
        noIncidents: {
            alignItems: 'center',
            justifyContent: 'center',
            paddingVertical: 30,
        },
        noIncidentsText: {
            color: colors.textSecondary,
            fontSize: 14,
            marginTop: 12,
        },
        incidentRow: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: colors.bgSecondary,
            padding: 16,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        incidentIconBadge: {
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: 'center',
            justifyContent: 'center',
        },
        incidentRowCategory: {
            color: colors.text,
            fontSize: 16,
            fontWeight: 'bold',
            marginBottom: 4,
        },
        incidentRowDesc: {
            color: colors.textSecondary,
            fontSize: 13,
        },
        categoriesContainer: {
            flexDirection: 'row',
            justifyContent: 'space-around',
            marginBottom: 12,
        },
        categoryButton: {
            width: 90,
            height: 90,
            borderRadius: 45,
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
        },
        holdOverlay: {
            position: 'absolute',
            width: 90,
            height: 90,
            borderRadius: 45,
            backgroundColor: '#fff',
        },
        holdHint: {
            color: colors.textMuted,
            fontSize: 11,
            textAlign: 'center',
            marginBottom: 30,
        },
        medicalButton: {
            backgroundColor: '#ef4444',
        },
        fireButton: {
            backgroundColor: '#f97316',
        },
        securityButton: {
            backgroundColor: colors.accent,
        },
        categoryText: {
            color: '#fff',
            fontSize: 10,
            fontWeight: 'bold',
            marginTop: 4,
        },
        sosButton: {
            width: 120,
            height: 120,
            borderRadius: 60,
            backgroundColor: '#ef4444',
            alignItems: 'center',
            justifyContent: 'center',
            alignSelf: 'center',
            marginBottom: 12,
            shadowColor: '#ef4444',
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.4,
            shadowRadius: 16,
            elevation: 10,
        },
        sosButtonActive: {
            backgroundColor: '#991b1b',
            shadowColor: '#991b1b',
        },
        sosText: {
            color: '#fff',
            fontSize: 14,
            fontWeight: 'bold',
            marginTop: 4,
        },
        secondaryActions: {
            flexDirection: 'row',
            justifyContent: 'center',
            gap: 20,
            marginBottom: 20,
        },
        secondaryButton: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            paddingVertical: 12,
            paddingHorizontal: 20,
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: colors.borderStrong,
        },
        secondaryButtonActive: {
            backgroundColor: '#ef4444',
            borderColor: '#ef4444',
        },
        secondaryButtonText: {
            color: colors.textSecondary,
            fontSize: 14,
            fontWeight: '600',
        },
        voiceText: {
            color: colors.textSecondary,
            fontSize: 12,
            fontWeight: '600',
            textAlign: 'center',
            marginBottom: 20,
        },
        transcriptionContainer: {
            backgroundColor: `${colors.accent}1A`,
            borderRadius: 12,
            padding: 16,
            marginBottom: 20,
            borderWidth: 1,
            borderColor: `${colors.accent}4D`,
            minHeight: 60,
        },
        transcriptionText: {
            color: colors.text,
            fontSize: 14,
            lineHeight: 20,
            textAlign: 'center',
        },
        swipeContainer: {
            marginTop: 'auto',
            marginBottom: 30,
        },
        responderDetails: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: colors.borderSubtle,
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 20,
            alignSelf: 'center',
        },
        statusDot: {
            width: 8,
            height: 8,
            borderRadius: 4,
            marginRight: 8,
        },
        responderText: {
            fontSize: 11,
            color: colors.text,
            fontWeight: 'bold',
            letterSpacing: 0.5,
        },
    });
}
