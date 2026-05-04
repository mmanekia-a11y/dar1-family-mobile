import React, { useState, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RouteProp } from '@react-navigation/native';
import { useTheme } from '../contexts/ThemeContext';
import type { WorkerTask } from '../types';

// ── Types ──────────────────────────────────────────────

type RootStackParamList = {
    TaskChecklist: { task: WorkerTask };
    ShiftMode: { sessionId: string | null; checkInInterval: number; locationOverride?: string };
    LoneWorker: undefined;
};

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'TaskChecklist'>;
    route: RouteProp<RootStackParamList, 'TaskChecklist'>;
};

// ── Checklist ──────────────────────────────────────────

const DEFAULT_CHECKLIST: { id: string; label: string; icon: string }[] = [
    { id: '1', label: 'ID badge verified and on person',          icon: 'badge' },
    { id: '2', label: 'PPE packed (gloves, mask, hand sanitiser)', icon: 'health-and-safety' },
    { id: '3', label: 'Patient file and visit notes reviewed',     icon: 'description' },
    { id: '4', label: 'Emergency contacts confirmed',              icon: 'contacts' },
    { id: '5', label: 'Device charged above 20%',                  icon: 'battery-charging-full' },
    { id: '6', label: 'Location services enabled',                 icon: 'location-on' },
    { id: '7', label: 'Supervisor notified of departure',          icon: 'person' },
    { id: '8', label: 'Estimated arrival communicated to patient', icon: 'schedule' },
];

const TASK_TYPE_LABEL: Record<WorkerTask['taskType'], string> = {
    home_visit: 'Home Visit',
    assessment: 'Assessment',
    medication: 'Medication',
    therapy:    'Therapy Session',
    other:      'Visit',
};

// ── Helpers ────────────────────────────────────────────

function formatScheduledTime(isoString?: string): string | null {
    if (!isoString) return null;
    const diffMin = Math.round((new Date(isoString).getTime() - Date.now()) / 60000);
    if (diffMin < 0) return 'Overdue';
    if (diffMin === 0) return 'Now';
    if (diffMin < 60) return `In ${diffMin} min`;
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    return `In ${h}h${m > 0 ? ` ${m}m` : ''}`;
}

// ── Component ──────────────────────────────────────────

export default function TaskChecklistScreen({ navigation, route }: Props) {
    const { task } = route.params;
    const { colors } = useTheme();
    const styles = useMemo(() => makeStyles(colors), [colors]);

    const [checked, setChecked] = useState<Set<string>>(new Set());

    const allChecked = checked.size === DEFAULT_CHECKLIST.length;
    const remaining  = DEFAULT_CHECKLIST.length - checked.size;

    const toggleItem = (id: string) => {
        setChecked(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const handleBeginSafeMode = () => {
        navigation.navigate('ShiftMode', {
            sessionId:      null,
            checkInInterval: 5 * 60,
            locationOverride: task.patientAddress,
        });
    };

    const timeLabel = formatScheduledTime(task.scheduledTime);

    return (
        <View style={styles.container}>
            <StatusBar barStyle={colors.statusBar} />

            {/* ── Header ── */}
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
                    <Icon name="arrow-back" size={22} color={colors.text} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Pre-Visit Checklist</Text>
                <View style={styles.headerSpacer} />
            </View>

            <ScrollView
                style={styles.scroll}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
            >
                {/* ── Task Info Card ── */}
                <View style={styles.taskCard}>
                    <View style={styles.taskCardTopRow}>
                        <View style={styles.taskTypeBadge}>
                            <Icon name="person-pin" size={12} color="#10b981" />
                            <Text style={styles.taskTypeBadgeText}>
                                {TASK_TYPE_LABEL[task.taskType]}
                            </Text>
                        </View>
                        {timeLabel && (
                            <View style={styles.timeBadge}>
                                <Icon name="schedule" size={12} color="#f59e0b" />
                                <Text style={styles.timeBadgeText}>{timeLabel}</Text>
                            </View>
                        )}
                    </View>

                    <Text style={styles.patientName}>{task.patientName}</Text>

                    <View style={styles.infoRow}>
                        <Icon name="location-on" size={14} color={colors.textMuted} />
                        <Text style={styles.infoText} numberOfLines={2}>{task.patientAddress}</Text>
                    </View>

                    {task.notes ? (
                        <View style={[styles.infoRow, { marginTop: 6 }]}>
                            <Icon name="info-outline" size={13} color={colors.textMuted} />
                            <Text style={styles.infoText}>{task.notes}</Text>
                        </View>
                    ) : null}
                </View>

                {/* ── Checklist Section ── */}
                <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>Before You Head Out</Text>
                    <Text style={styles.sectionProgress}>
                        {checked.size}/{DEFAULT_CHECKLIST.length} completed
                    </Text>
                </View>

                <View style={styles.checklist}>
                    {DEFAULT_CHECKLIST.map((item, index) => {
                        const isChecked = checked.has(item.id);
                        const isLast = index === DEFAULT_CHECKLIST.length - 1;
                        return (
                            <TouchableOpacity
                                key={item.id}
                                style={[
                                    styles.checklistItem,
                                    isChecked && styles.checklistItemChecked,
                                    isLast    && styles.checklistItemLast,
                                ]}
                                onPress={() => toggleItem(item.id)}
                                activeOpacity={0.7}
                            >
                                <View style={[styles.checkbox, isChecked && styles.checkboxChecked]}>
                                    {isChecked && <Icon name="check" size={13} color="#fff" />}
                                </View>
                                <Icon
                                    name={item.icon}
                                    size={18}
                                    color={isChecked ? colors.textMuted : colors.textSecondary}
                                    style={styles.checklistIcon}
                                />
                                <Text style={[
                                    styles.checklistLabel,
                                    isChecked && styles.checklistLabelChecked,
                                ]}>
                                    {item.label}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>

                {!allChecked && (
                    <Text style={styles.hint}>
                        Complete all {DEFAULT_CHECKLIST.length} items to begin your safe-mode visit
                    </Text>
                )}

                <View style={{ height: 16 }} />
            </ScrollView>

            {/* ── Footer CTA ── */}
            <View style={styles.footer}>
                <TouchableOpacity
                    style={[styles.beginBtn, !allChecked && styles.beginBtnDisabled]}
                    onPress={handleBeginSafeMode}
                    disabled={!allChecked}
                    activeOpacity={0.85}
                >
                    <Icon
                        name="shield"
                        size={20}
                        color={allChecked ? '#fff' : colors.textMuted}
                    />
                    <Text style={[
                        styles.beginBtnText,
                        !allChecked && styles.beginBtnTextDisabled,
                    ]}>
                        Begin Safe Mode
                    </Text>
                    <Icon
                        name="arrow-forward"
                        size={18}
                        color={allChecked ? '#fff' : colors.textMuted}
                    />
                </TouchableOpacity>
                {!allChecked && (
                    <Text style={styles.footerHint}>
                        {remaining} item{remaining !== 1 ? 's' : ''} remaining
                    </Text>
                )}
            </View>
        </View>
    );
}

// ── Styles ─────────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof import('../contexts/ThemeContext').useTheme>['colors']) {
    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.bg,
        },

        // ── Header ──
        header: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingTop: 58,
            paddingHorizontal: 20,
            paddingBottom: 16,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.85)' : 'rgba(248,250,252,0.92)',
            borderBottomWidth: 1,
            borderBottomColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)',
        },
        backBtn: {
            padding: 4,
            width: 38,
        },
        headerTitle: {
            fontSize: 17,
            fontWeight: '700',
            color: colors.text,
            letterSpacing: 0.3,
        },
        headerSpacer: {
            width: 38,
        },

        // ── Scroll ──
        scroll: {
            flex: 1,
        },
        scrollContent: {
            paddingHorizontal: 16,
            paddingTop: 20,
        },

        // ── Task Card ──
        taskCard: {
            backgroundColor: colors.bgCard,
            borderRadius: 18,
            borderWidth: 1,
            borderColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
            padding: 18,
            marginBottom: 24,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: 4 },
            shadowOpacity: colors.isDark ? 0.4 : 0.1,
            shadowRadius: 12,
            elevation: 6,
        },
        taskCardTopRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            marginBottom: 12,
        },
        taskTypeBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: 'rgba(16,185,129,0.12)',
            borderRadius: 8,
            paddingHorizontal: 8,
            paddingVertical: 4,
        },
        taskTypeBadgeText: {
            fontSize: 11,
            fontWeight: '700',
            color: '#10b981',
            letterSpacing: 0.3,
        },
        timeBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            backgroundColor: 'rgba(245,158,11,0.12)',
            borderRadius: 8,
            paddingHorizontal: 8,
            paddingVertical: 4,
        },
        timeBadgeText: {
            fontSize: 11,
            fontWeight: '700',
            color: '#f59e0b',
            letterSpacing: 0.3,
        },
        patientName: {
            fontSize: 22,
            fontWeight: '800',
            color: colors.text,
            marginBottom: 10,
            letterSpacing: 0.2,
        },
        infoRow: {
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 6,
        },
        infoText: {
            flex: 1,
            fontSize: 13,
            color: colors.textMuted,
            lineHeight: 19,
            fontWeight: '500',
        },

        // ── Section Header ──
        sectionHeader: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
        },
        sectionTitle: {
            fontSize: 15,
            fontWeight: '700',
            color: colors.text,
            letterSpacing: 0.2,
        },
        sectionProgress: {
            fontSize: 12,
            fontWeight: '600',
            color: colors.textMuted,
        },

        // ── Checklist ──
        checklist: {
            backgroundColor: colors.bgCard,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
            overflow: 'hidden',
        },
        checklistItem: {
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 16,
            paddingVertical: 14,
            borderBottomWidth: 1,
            borderBottomColor: colors.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',
            gap: 12,
        },
        checklistItemChecked: {
            backgroundColor: colors.isDark ? 'rgba(16,185,129,0.06)' : 'rgba(16,185,129,0.04)',
        },
        checklistItemLast: {
            borderBottomWidth: 0,
        },
        checkbox: {
            width: 22,
            height: 22,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: colors.isDark ? 'rgba(255,255,255,0.20)' : 'rgba(0,0,0,0.20)',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
        },
        checkboxChecked: {
            backgroundColor: '#10b981',
            borderColor: '#10b981',
        },
        checklistIcon: {
            flexShrink: 0,
        },
        checklistLabel: {
            flex: 1,
            fontSize: 14,
            fontWeight: '500',
            color: colors.text,
            lineHeight: 20,
        },
        checklistLabelChecked: {
            color: colors.textMuted,
            textDecorationLine: 'line-through',
        },

        // ── Hint text ──
        hint: {
            fontSize: 12,
            color: colors.textMuted,
            textAlign: 'center',
            marginTop: 16,
            lineHeight: 18,
            paddingHorizontal: 20,
        },

        // ── Footer ──
        footer: {
            paddingHorizontal: 16,
            paddingBottom: 44,
            paddingTop: 16,
            backgroundColor: colors.isDark ? 'rgba(7,11,20,0.88)' : 'rgba(248,250,252,0.95)',
            borderTopWidth: 1,
            borderTopColor: colors.isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.07)',
            alignItems: 'center',
            gap: 8,
        },
        beginBtn: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            backgroundColor: '#10b981',
            borderRadius: 16,
            paddingVertical: 18,
            width: '100%',
        },
        beginBtnDisabled: {
            backgroundColor: colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
        },
        beginBtnText: {
            fontSize: 16,
            fontWeight: '800',
            color: '#fff',
            letterSpacing: 0.5,
        },
        beginBtnTextDisabled: {
            color: colors.textMuted,
        },
        footerHint: {
            fontSize: 12,
            color: colors.textMuted,
            fontWeight: '500',
        },
    });
}
