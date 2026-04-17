import React, { useState, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    ActivityIndicator,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { IncidentCategory, SOPItem } from '../types';
import { useAuth } from '../contexts/AuthContext';
import { apiRequest } from '../utils/apiClient';
import { useTheme } from '../contexts/ThemeContext';

type RootStackParamList = {
    Idle: undefined;
    Timeline: any;
    SOP: {
        category: IncidentCategory;
        incidentId: string;
        sopId?: string;
    };
};

type Props = NativeStackScreenProps<RootStackParamList, 'SOP'>;

// Simulated SOP data
const getSOP = (category: IncidentCategory): SOPItem[] => {
    if (category === 'MEDICAL') {
        return [
            {
                id: 'med-1',
                title: 'Initial Assessment',
                category: 'MEDICAL',
                priority: 'HIGH',
                steps: [
                    'Ensure scene safety before approaching',
                    'Check patient responsiveness',
                    'Assess airway, breathing, and circulation (ABC)',
                    'Call for advanced medical support if needed',
                    'Begin CPR if patient is unresponsive and not breathing',
                ],
            },
            {
                id: 'med-2',
                title: 'Vital Signs Monitoring',
                category: 'MEDICAL',
                priority: 'HIGH',
                steps: [
                    'Check pulse rate and rhythm',
                    'Measure blood pressure',
                    'Assess respiratory rate',
                    'Monitor oxygen saturation',
                    'Record all readings with timestamps',
                ],
            },
            {
                id: 'med-3',
                title: 'Patient Handoff to EMS',
                category: 'MEDICAL',
                priority: 'MEDIUM',
                steps: [
                    'Provide patient condition summary',
                    'Share vital signs and timeline',
                    'Mention any medications administered',
                    'Transfer patient care to paramedics',
                    'Document handoff time',
                ],
            },
        ];
    } else if (category === 'FIRE') {
        return [
            {
                id: 'fire-1',
                title: 'Fire Safety Protocol',
                category: 'FIRE',
                priority: 'HIGH',
                steps: [
                    'Activate fire alarm immediately',
                    'Evacuate all personnel from danger zone',
                    'Close doors to contain fire spread',
                    'Do not use elevators',
                    'Call 911 and report fire location',
                ],
            },
            {
                id: 'fire-2',
                title: 'Small Fire Response',
                category: 'FIRE',
                priority: 'MEDIUM',
                steps: [
                    'Use appropriate fire extinguisher (PASS method)',
                    'Pull pin, Aim at base, Squeeze handle, Sweep side to side',
                    'Maintain clear exit path behind you',
                    'If fire grows, evacuate immediately',
                    'Report to fire department on arrival',
                ],
            },
        ];
    } else if (category === 'SECURITY') {
        return [
            {
                id: 'sec-1',
                title: 'Security Threat Response',
                category: 'SECURITY',
                priority: 'HIGH',
                steps: [
                    'Alert security personnel immediately',
                    'Lock down affected area',
                    'Notify all personnel of threat',
                    'Evacuate or shelter in place as appropriate',
                    'Do not confront the threat directly',
                ],
            },
            {
                id: 'sec-2',
                title: 'Lockdown Procedure',
                category: 'SECURITY',
                priority: 'HIGH',
                steps: [
                    'Lock and barricade all doors',
                    'Turn off lights',
                    'Stay away from windows and doors',
                    'Silence all phones and devices',
                    'Wait for all-clear from authorities',
                ],
            },
        ];
    }
    return [];
};

export default function SOPScreen({ route, navigation }: Props) {
    const { category, incidentId, sopId } = route.params;
    const { authState } = useAuth();
    const isResponder = authState.isAuthenticated && authState.role === 'RESPONDER';
    const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
    const [completedSteps, setCompletedSteps] = useState<Set<string>>(new Set());
    const [sops, setSops] = useState<SOPItem[]>(getSOP(category));
    const [loading, setLoading] = useState(!!sopId);
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    useEffect(() => {
        if (!sopId) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await apiRequest<any>(`/sops/${sopId}`);
                const data = (res as any)?.data ?? res;
                if (cancelled || !data) return;

                // Map backend SOPOut to SOPItem[].
                // The backend checklist is an array of { title, items[] } sections;
                // fall back to a single item built from the flat steps array.
                if (Array.isArray(data.checklist) && data.checklist.length > 0) {
                    setSops(
                        data.checklist.map((section: any, i: number) => ({
                            id: `${data.id}-${i}`,
                            title: section.title ?? `Step ${i + 1}`,
                            steps: Array.isArray(section.items) ? section.items : [],
                            category,
                            priority: i === 0 ? 'HIGH' : 'MEDIUM',
                        }))
                    );
                } else if (Array.isArray(data.steps) && data.steps.length > 0) {
                    setSops([{
                        id: data.id,
                        title: data.name ?? 'Procedure',
                        steps: data.steps,
                        category,
                        priority: 'HIGH',
                    }]);
                }
            } catch {
                // keep hardcoded fallback already in state
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [sopId, category]);

    const toggleExpand = (id: string) => {
        const newExpanded = new Set(expandedItems);
        if (newExpanded.has(id)) {
            newExpanded.delete(id);
        } else {
            newExpanded.add(id);
        }
        setExpandedItems(newExpanded);
    };

    const toggleStep = (stepKey: string) => {
        const newCompleted = new Set(completedSteps);
        if (newCompleted.has(stepKey)) {
            newCompleted.delete(stepKey);
        } else {
            newCompleted.add(stepKey);
        }
        setCompletedSteps(newCompleted);
    };

    const categoryColor =
        category === 'MEDICAL' ? '#ef4444' : category === 'FIRE' ? '#f97316' : '#3b82f6';

    const getPriorityColor = (priority: SOPItem['priority']) => {
        switch (priority) {
            case 'HIGH':
                return '#ef4444';
            case 'MEDIUM':
                return '#f59e0b';
            case 'LOW':
                return '#10b981';
            default:
                return '#64748b';
        }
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
                    <Text style={styles.headerTitle}>STANDARD PROCEDURES</Text>
                    <Text style={styles.incidentId}>#{incidentId} • {category}</Text>
                </View>
                <View style={{ width: 24 }} />
            </View>

            <ScrollView style={styles.content}>
                <View style={styles.infoCard}>
                    <Icon name="info-outline" size={20} color="#3b82f6" />
                    <Text style={styles.infoText}>
                        Follow these procedures in order. Tap to expand each section.
                    </Text>
                </View>

                {loading ? (
                    <ActivityIndicator color="#3b82f6" style={{ marginTop: 40 }} />
                ) : null}

                {!loading && sops.map((sop, index) => {
                    const isExpanded = expandedItems.has(sop.id);
                    return (
                        <View key={sop.id} style={styles.sopCard}>
                            <TouchableOpacity
                                style={styles.sopHeader}
                                onPress={() => toggleExpand(sop.id)}>
                                <View style={styles.sopHeaderLeft}>
                                    <View style={styles.stepNumber}>
                                        <Text style={styles.stepNumberText}>{index + 1}</Text>
                                    </View>
                                    <View style={styles.sopTitleContainer}>
                                        <Text style={styles.sopTitle}>{sop.title}</Text>
                                        <View
                                            style={[
                                                styles.priorityBadge,
                                                { backgroundColor: `${getPriorityColor(sop.priority)}33` },
                                            ]}>
                                            <Text
                                                style={[
                                                    styles.priorityText,
                                                    { color: getPriorityColor(sop.priority) },
                                                ]}>
                                                {sop.priority}
                                            </Text>
                                        </View>
                                    </View>
                                </View>
                                <Icon
                                    name={isExpanded ? 'expand-less' : 'expand-more'}
                                    size={24}
                                    color={colors.textSecondary}
                                />
                            </TouchableOpacity>

                            {isExpanded && (
                                <View style={styles.sopContent}>
                                    {sop.steps.map((step, stepIndex) => {
                                        const stepKey = `${sop.id}-${stepIndex}`;
                                        const isComplete = completedSteps.has(stepKey);
                                        return (
                                            <TouchableOpacity
                                                key={stepIndex}
                                                style={styles.stepItem}
                                                onPress={() => isResponder && toggleStep(stepKey)}
                                                activeOpacity={isResponder ? 0.6 : 1}>
                                                {isResponder ? (
                                                    <View style={[
                                                        styles.checkbox,
                                                        isComplete && styles.checkboxComplete,
                                                    ]}>
                                                        {isComplete && (
                                                            <Icon name="check" size={14} color="#fff" />
                                                        )}
                                                    </View>
                                                ) : (
                                                    <View style={styles.stepBullet}>
                                                        <View style={styles.stepBulletDot} />
                                                    </View>
                                                )}
                                                <Text style={[
                                                    styles.stepText,
                                                    isComplete && styles.stepTextComplete,
                                                ]}>{step}</Text>
                                            </TouchableOpacity>
                                        );
                                    })}
                                </View>
                            )}
                        </View>
                    );
                })}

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
        infoCard: {
            flexDirection: 'row',
            backgroundColor: 'rgba(59, 130, 246, 0.1)',
            borderWidth: 1,
            borderColor: 'rgba(59, 130, 246, 0.3)',
            borderRadius: 12,
            padding: 16,
            marginBottom: 20,
        },
        infoText: {
            flex: 1,
            marginLeft: 12,
            fontSize: 13,
            color: colors.textSecondary,
            lineHeight: 20,
        },
        sopCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 12,
            marginBottom: 12,
            overflow: 'hidden',
        },
        sopHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: 16,
        },
        sopHeaderLeft: {
            flexDirection: 'row',
            alignItems: 'center',
            flex: 1,
        },
        stepNumber: {
            width: 32,
            height: 32,
            borderRadius: 16,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            marginRight: 12,
        },
        stepNumberText: {
            fontSize: 14,
            fontWeight: 'bold',
            color: '#fff',
        },
        sopTitleContainer: {
            flex: 1,
        },
        sopTitle: {
            fontSize: 15,
            fontWeight: 'bold',
            color: colors.text,
            marginBottom: 6,
        },
        priorityBadge: {
            alignSelf: 'flex-start',
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 6,
        },
        priorityText: {
            fontSize: 9,
            fontWeight: 'bold',
        },
        sopContent: {
            paddingHorizontal: 16,
            paddingBottom: 16,
            borderTopWidth: 1,
            borderTopColor: colors.borderSubtle,
        },
        stepItem: {
            flexDirection: 'row',
            marginTop: 12,
        },
        stepBullet: {
            width: 20,
            paddingTop: 6,
            alignItems: 'center',
        },
        stepBulletDot: {
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: colors.accent,
        },
        stepText: {
            flex: 1,
            fontSize: 13,
            color: colors.text,
            lineHeight: 20,
            marginLeft: 8,
        },
        stepTextComplete: {
            textDecorationLine: 'line-through',
            color: colors.textMuted,
        },
        checkbox: {
            width: 22,
            height: 22,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
            marginTop: 1,
        },
        checkboxComplete: {
            backgroundColor: '#10b981',
            borderColor: '#10b981',
        },
        bottomPadding: {
            height: 40,
        },
    });
}
