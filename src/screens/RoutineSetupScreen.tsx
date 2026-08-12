import React, { useState, useCallback, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    ScrollView,
    Switch,
    Modal,
    TextInput,
    Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RoutineCategory, RoutineRecurrence } from '../types';
import { COLORS, TYPE_SCALE, RADIUS, SHADOW } from '../care/theme';
import { MOCK_PROFILE, MOCK_FAMILY, CATEGORY_META, getCategoryMeta, formatTime } from '../care/mockData';
import { useRoutine, type CalendarEvent, TODAY } from '../care/RoutineContext';

type RootStackParamList = { Home: undefined; RoutineSetup: undefined };
type Props = { navigation: NativeStackNavigationProp<RootStackParamList, 'RoutineSetup'> };

const CATEGORIES: RoutineCategory[] = ['health_medical', 'financial_legal', 'home_services', 'social_community', 'personal_errands', 'other'];
const RECURRENCES: { key: RoutineRecurrence; label: string }[] = [
    { key: 'daily', label: 'Every day' },
    { key: 'weekdays', label: 'Weekdays' },
    { key: 'weekends', label: 'Weekends' },
    { key: 'custom', label: 'Custom' },
];

type Draft = {
    id: string | null;
    title: string;
    time: string;
    category: RoutineCategory;
    recurrence: RoutineRecurrence;
    notes: string;
    important: boolean;
};

const emptyDraft = (): Draft => ({
    id: null,
    title: '',
    time: '09:00',
    category: 'health_medical',
    recurrence: 'daily',
    notes: '',
    important: false,
});

export default function RoutineSetupScreen({ navigation }: Props) {
    const { events, addEvent, updateEvent, deleteEvent, newEventId } = useRoutine();
    const [sharing, setSharing] = useState(MOCK_PROFILE.sharing);
    const [modalOpen, setModalOpen] = useState(false);
    const [draft, setDraft] = useState<Draft>(emptyDraft());

    // De-duplicate by backendId so recurring events don't appear multiple times
    const items = useMemo(() => {
        const seen = new Set<string>();
        return events
            .filter(e => {
                const key = e.backendId ?? e.id;
                if (seen.has(key)) { return false; }
                seen.add(key);
                return true;
            })
            .sort((a, b) => a.time.localeCompare(b.time));
    }, [events]);

    const openAdd = useCallback(() => {
        setDraft(emptyDraft());
        setModalOpen(true);
    }, []);

    const openEdit = useCallback((item: CalendarEvent) => {
        setDraft({
            id: item.id,
            title: item.title,
            time: item.time,
            category: item.category,
            recurrence: item.recurrence === 'custom' ? 'custom' : item.recurrence,
            notes: item.notes ?? '',
            important: !!item.important,
        });
        setModalOpen(true);
    }, []);

    const save = useCallback(() => {
        if (!draft.title.trim()) {
            Alert.alert('Add a name', 'Please give this routine a name.');
            return;
        }
        if (draft.id) {
            updateEvent(draft.id, {
                title: draft.title.trim(),
                time: draft.time,
                category: draft.category,
                recurrence: draft.recurrence,
                notes: draft.notes.trim() || undefined,
                important: draft.important,
            });
        } else {
            addEvent({
                id: newEventId(),
                title: draft.title.trim(),
                time: draft.time,
                category: draft.category,
                recurrence: draft.recurrence,
                notes: draft.notes.trim() || undefined,
                important: draft.important,
                completed: false,
                date: TODAY,
            });
        }
        setModalOpen(false);
    }, [draft, addEvent, updateEvent, newEventId]);

    const remove = useCallback((id: string) => {
        Alert.alert('Remove this item?', undefined, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => deleteEvent(id, true) },
        ]);
    }, [deleteEvent]);

    return (
        <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
            <StatusBar barStyle="dark-content" backgroundColor={COLORS.bg} />

            <View style={styles.topBar}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
                    <Icon name="arrow-back" size={28} color={COLORS.text} />
                </TouchableOpacity>
                <Text style={styles.topTitle}>Routine & Sharing</Text>
                <View style={{ width: 44 }} />
            </View>

            <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
                {/* Sharing — the profile owner controls what family sees */}
                <Text style={styles.sectionTitle}>What {MOCK_PROFILE.name} shares</Text>
                <Text style={styles.sectionHint}>
                    {MOCK_PROFILE.name} chooses what linked family can see.
                </Text>
                <View style={styles.card}>
                    <ShareRow
                        icon="checklist"
                        label="Daily routine"
                        value={sharing.routines}
                        onChange={v => setSharing(s => ({ ...s, routines: v }))}
                    />
                    <Divider />
                    <ShareRow
                        icon="favorite"
                        label="Safe Score"
                        value={sharing.score}
                        onChange={v => setSharing(s => ({ ...s, score: v }))}
                    />
                    <Divider />
                    <ShareRow
                        icon="place"
                        label="Location"
                        value={sharing.location}
                        onChange={v => setSharing(s => ({ ...s, location: v }))}
                    />
                </View>

                {/* Linked family */}
                <Text style={styles.sectionTitle}>Family</Text>
                <View style={styles.card}>
                    {MOCK_FAMILY.map((f, idx) => (
                        <View key={f.id}>
                            {idx > 0 && <Divider />}
                            <View style={styles.familyRow}>
                                <View style={styles.avatar}>
                                    <Text style={styles.avatarTxt}>{f.name[0]}</Text>
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.familyName}>{f.name}</Text>
                                    <Text style={styles.familyRel}>{f.relationship}</Text>
                                </View>
                                <View style={styles.linkedPill}>
                                    <Text style={styles.linkedTxt}>Linked</Text>
                                </View>
                            </View>
                        </View>
                    ))}
                    <Divider />
                    <TouchableOpacity style={styles.addFamily} onPress={() => Alert.alert('Invite family', 'Share code: MANTLE-4827')}>
                        <Icon name="person-add" size={24} color={COLORS.primary} />
                        <Text style={styles.addFamilyTxt}>Invite a family member</Text>
                    </TouchableOpacity>
                </View>

                {/* Routine items */}
                <View style={styles.itemsHeader}>
                    <Text style={styles.sectionTitle}>Daily routine</Text>
                    <TouchableOpacity style={styles.addBtn} onPress={openAdd}>
                        <Icon name="add" size={24} color={COLORS.white} />
                        <Text style={styles.addBtnTxt}>Add</Text>
                    </TouchableOpacity>
                </View>

                {items.map(item => {
                    const meta = getCategoryMeta(item.category);
                    return (
                        <TouchableOpacity key={item.id} style={styles.itemRow} onPress={() => openEdit(item)}>
                            <View style={[styles.iconChip, { backgroundColor: meta.soft }]}>
                                <Icon name={meta.icon} size={24} color={meta.color} />
                            </View>
                            <View style={{ flex: 1, marginLeft: 14 }}>
                                <Text style={styles.itemTitle}>{item.title}</Text>
                                <Text style={styles.itemMeta}>{formatTime(item.time)} · {meta.label}</Text>
                            </View>
                            {item.important && <Icon name="flag" size={22} color={COLORS.red} style={{ marginRight: 8 }} />}
                            <TouchableOpacity onPress={() => remove(item.id)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                                <Icon name="delete-outline" size={26} color={COLORS.textMuted} />
                            </TouchableOpacity>
                        </TouchableOpacity>
                    );
                })}

                <View style={{ height: 24 }} />
            </ScrollView>

            {/* Add / edit modal */}
            <Modal visible={modalOpen} animationType="slide" transparent onRequestClose={() => setModalOpen(false)}>
                <View style={styles.modalBackdrop}>
                    <View style={styles.modalSheet}>
                        <ScrollView showsVerticalScrollIndicator={false}>
                            <View style={styles.modalHandle} />
                            <Text style={styles.modalTitle}>{draft.id ? 'Edit item' : 'New item'}</Text>

                            <Text style={styles.fieldLabel}>Name</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="e.g. Morning blood pressure pill"
                                placeholderTextColor={COLORS.textMuted}
                                value={draft.title}
                                onChangeText={t => setDraft(d => ({ ...d, title: t }))}
                            />

                            <Text style={styles.fieldLabel}>Time (24h, HH:mm)</Text>
                            <TextInput
                                style={styles.input}
                                placeholder="09:00"
                                placeholderTextColor={COLORS.textMuted}
                                keyboardType="numbers-and-punctuation"
                                value={draft.time}
                                onChangeText={t => setDraft(d => ({ ...d, time: t }))}
                            />

                            <Text style={styles.fieldLabel}>Category</Text>
                            <View style={styles.chipRow}>
                                {CATEGORIES.map(c => (
                                    <Chip
                                        key={c}
                                        label={CATEGORY_META[c].label}
                                        active={draft.category === c}
                                        onPress={() => setDraft(d => ({ ...d, category: c }))}
                                    />
                                ))}
                            </View>

                            <Text style={styles.fieldLabel}>Repeats</Text>
                            <View style={styles.chipRow}>
                                {RECURRENCES.map(r => (
                                    <Chip
                                        key={r.key}
                                        label={r.label}
                                        active={draft.recurrence === r.key}
                                        onPress={() => setDraft(d => ({ ...d, recurrence: r.key }))}
                                    />
                                ))}
                            </View>

                            <Text style={styles.fieldLabel}>Notes (optional)</Text>
                            <TextInput
                                style={[styles.input, { height: 80, textAlignVertical: 'top' }]}
                                placeholder="e.g. One tablet with water"
                                placeholderTextColor={COLORS.textMuted}
                                multiline
                                value={draft.notes}
                                onChangeText={t => setDraft(d => ({ ...d, notes: t }))}
                            />

                            <View style={styles.importantRow}>
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.importantLabel}>Mark as important</Text>
                                    <Text style={styles.importantHint}>Highlighted for {MOCK_PROFILE.name}</Text>
                                </View>
                                <Switch
                                    value={draft.important}
                                    onValueChange={v => setDraft(d => ({ ...d, important: v }))}
                                    trackColor={{ false: COLORS.border, true: COLORS.primary }}
                                />
                            </View>

                            <TouchableOpacity style={styles.saveBtn} onPress={save}>
                                <Text style={styles.saveBtnTxt}>{draft.id ? 'Save changes' : 'Add to routine'}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.cancelBtn} onPress={() => setModalOpen(false)}>
                                <Text style={styles.cancelBtnTxt}>Cancel</Text>
                            </TouchableOpacity>
                        </ScrollView>
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

function ShareRow({ icon, label, value, onChange }: { icon: string; label: string; value: boolean; onChange: (v: boolean) => void }) {
    return (
        <View style={styles.shareRow}>
            <Icon name={icon} size={26} color={COLORS.primary} />
            <Text style={styles.shareLabel}>{label}</Text>
            <Switch
                value={value}
                onValueChange={onChange}
                trackColor={{ false: COLORS.border, true: COLORS.primary }}
            />
        </View>
    );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
    return (
        <TouchableOpacity
            style={[styles.chip, active && styles.chipActive]}
            onPress={onPress}>
            <Text style={[styles.chipTxt, active && styles.chipTxtActive]}>{label}</Text>
        </TouchableOpacity>
    );
}

const Divider = () => <View style={styles.divider} />;

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: COLORS.bg },
    topBar: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    backBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
    topTitle: { flex: 1, textAlign: 'center', fontSize: TYPE_SCALE.heading, fontWeight: '800', color: COLORS.text },
    scroll: { padding: 20, paddingTop: 8 },

    sectionTitle: { fontSize: TYPE_SCALE.heading, fontWeight: '800', color: COLORS.text, marginTop: 20, marginBottom: 4 },
    sectionHint: { fontSize: TYPE_SCALE.label, color: COLORS.textSecondary, marginBottom: 12 },

    card: {
        backgroundColor: COLORS.card,
        borderRadius: RADIUS,
        borderWidth: 1,
        borderColor: COLORS.border,
        paddingHorizontal: 16,
        ...SHADOW,
    },
    divider: { height: 1, backgroundColor: COLORS.border },
    iconChip: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },

    shareRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
    shareLabel: { flex: 1, fontSize: TYPE_SCALE.body, fontWeight: '600', color: COLORS.text, marginLeft: 14 },

    familyRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
    avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
    avatarTxt: { color: COLORS.white, fontSize: 22, fontWeight: '800' },
    familyName: { fontSize: TYPE_SCALE.body, fontWeight: '700', color: COLORS.text },
    familyRel: { fontSize: TYPE_SCALE.label, color: COLORS.textSecondary, marginTop: 2 },
    linkedPill: { backgroundColor: COLORS.greenSoft, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
    linkedTxt: { color: COLORS.green, fontWeight: '700', fontSize: 14 },
    addFamily: { flexDirection: 'row', alignItems: 'center', paddingVertical: 16 },
    addFamilyTxt: { fontSize: TYPE_SCALE.body, fontWeight: '700', color: COLORS.primary, marginLeft: 12 },

    itemsHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    addBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primary, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, marginTop: 16 },
    addBtnTxt: { color: COLORS.white, fontWeight: '800', fontSize: TYPE_SCALE.label, marginLeft: 4 },

    itemRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: COLORS.card,
        borderRadius: RADIUS,
        padding: 16,
        marginBottom: 12,
        borderWidth: 1,
        borderColor: COLORS.border,
        ...SHADOW,
    },
    itemTitle: { fontSize: TYPE_SCALE.body, fontWeight: '700', color: COLORS.text },
    itemMeta: { fontSize: TYPE_SCALE.label, color: COLORS.textMuted, marginTop: 4 },

    // Modal
    modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
    modalSheet: { backgroundColor: COLORS.bg, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, maxHeight: '90%' },
    modalHandle: { alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: COLORS.borderStrong, marginBottom: 16 },
    modalTitle: { fontSize: TYPE_SCALE.title, fontWeight: '800', color: COLORS.text, marginBottom: 16 },
    fieldLabel: { fontSize: TYPE_SCALE.label, fontWeight: '700', color: COLORS.textSecondary, marginTop: 16, marginBottom: 8 },
    input: {
        backgroundColor: COLORS.card,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: COLORS.borderStrong,
        paddingHorizontal: 16,
        paddingVertical: 14,
        fontSize: TYPE_SCALE.body,
        color: COLORS.text,
    },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: { borderRadius: 12, borderWidth: 1, borderColor: COLORS.borderStrong, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: COLORS.card },
    chipActive: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
    chipTxt: { fontSize: TYPE_SCALE.label, fontWeight: '600', color: COLORS.textSecondary },
    chipTxtActive: { color: COLORS.white },
    importantRow: { flexDirection: 'row', alignItems: 'center', marginTop: 20, backgroundColor: COLORS.card, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, padding: 16 },
    importantLabel: { fontSize: TYPE_SCALE.body, fontWeight: '700', color: COLORS.text },
    importantHint: { fontSize: 14, color: COLORS.textMuted, marginTop: 2 },
    saveBtn: { backgroundColor: COLORS.primary, borderRadius: 16, paddingVertical: 16, alignItems: 'center', marginTop: 24 },
    saveBtnTxt: { color: COLORS.white, fontSize: TYPE_SCALE.body, fontWeight: '800' },
    cancelBtn: { paddingVertical: 16, alignItems: 'center', marginTop: 4, marginBottom: 8 },
    cancelBtnTxt: { color: COLORS.textSecondary, fontSize: TYPE_SCALE.body, fontWeight: '600' },
});
