import React, { useMemo, useState, useCallback, useRef } from 'react';
import DateTimePicker from '@react-native-community/datetimepicker';
import {
    View,
    Text,
    TouchableOpacity,
    ScrollView,
    StyleSheet,
    StatusBar,
    Modal,
    KeyboardAvoidingView,
    Platform,
    TextInput,
    Alert,
    Keyboard,
    ActivityIndicator,
    Image,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { CATEGORY_META, getCategoryMeta, formatTime } from '../care/mockData';
import type { RoutineCategory, EventStatus, PodAssistanceNeed } from '../types';
import { useRoutine, isSameDay, addDays, TODAY, type CalendarEvent } from '../care/RoutineContext';
import { requestPodAssistance, type ActivePodAssistance } from '../utils/podAssistance';
import type { CalendarEventVisibility } from '../utils/calendarApi';
import { uploadWalletDoc, pollWalletDocUntilParsed } from '../utils/walletApi';
import { DARK, LIGHT, type Palette } from './calendarTheme';

type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Calendar'>;
};

const DAY_LABELS   = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ABBREVS  = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const CATEGORIES: RoutineCategory[] = ['health_medical', 'financial_legal', 'home_services', 'social_community', 'personal_errands', 'other'];

// Five years out so doctors' appointments and procedures can be scheduled far ahead
const MAX_FUTURE_DATE = new Date(TODAY.getFullYear() + 5, TODAY.getMonth(), TODAY.getDate());

type DraftRecurrence = 'once' | 'daily' | 'weekdays' | 'weekends' | 'custom';

const RECURRENCE_OPTIONS: { key: DraftRecurrence; label: string }[] = [
    { key: 'once',     label: 'Once'     },
    { key: 'daily',    label: 'Daily'    },
    { key: 'weekdays', label: 'Weekdays' },
    { key: 'weekends', label: 'Weekends' },
    { key: 'custom',   label: 'Custom'   },
];

const STATUS_OPTIONS: { key: EventStatus; label: string; icon: string }[] = [
    { key: 'not_completed',   label: 'Not Completed',   icon: 'radio-button-unchecked' },
    { key: 'completed',       label: 'Completed',       icon: 'check-circle'           },
    { key: 'needs_assistance', label: 'Needs Assistance', icon: 'front-hand'            },
    { key: 'rescheduled',     label: 'Rescheduled',     icon: 'update'                  },
];

function statusColor(status: EventStatus, T: Palette): string {
    switch (status) {
        case 'completed':        return T.green;
        case 'needs_assistance': return T.amber;
        case 'rescheduled':      return T.textSec;
        default:                 return T.textDim;
    }
}

const POD_ASSISTANCE_OPTIONS: { key: PodAssistanceNeed; label: string; icon?: string }[] = [
    { key: 'none',            label: 'None (Default)' },
    { key: 'need_ride',       label: 'Need ride',      icon: 'directions-car' },
    { key: 'need_companion',  label: 'Need companion', icon: 'groups'         },
];

const VISIBILITY_OPTIONS: { key: CalendarEventVisibility; label: string; icon: string; hint: string }[] = [
    { key: 'private', label: 'Private', icon: 'lock',   hint: 'Only you can see this event' },
    { key: 'public',  label: 'Public',  icon: 'public', hint: 'Visible to your family/care circle' },
];

function recurrenceLabel(event: CalendarEvent): string | null {
    if (event.recurrence === 'daily') return 'Daily';
    if (event.recurrence === 'weekdays') return 'Weekdays';
    if (event.recurrence === 'weekends') return 'Weekends';
    if (event.recurrence === 'custom' && event.days?.length) {
        return event.days.map(d => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d]).join(', ');
    }
    return null;
}

function timeStrToDate(time: string): Date {
    const [h, m] = time.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
}

function dateToTimeStr(date: Date): string {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "2026-08-20" + "14:30" (or a datetime_local fallback) → a local Date, or null if nothing usable. */
function parseAppointmentDate(date: string | null, time: string | null, datetimeLocal: string | null): Date | null {
    if (date) {
        const [y, m, d] = date.split('-').map(Number);
        if (!y || !m || !d) return null;
        const dt = new Date(y, m - 1, d);
        if (time) {
            const [h, min] = time.split(':').map(Number);
            dt.setHours(h || 0, min || 0, 0, 0);
        }
        return dt;
    }
    if (datetimeLocal) {
        const dt = new Date(datetimeLocal);
        if (!Number.isNaN(dt.getTime())) return dt;
    }
    return null;
}

// ── Month grid ────────────────────────────────────────────
function MonthGrid({
    month,
    selectedDay,
    events,
    onDayPress,
    onPrevMonth,
    onNextMonth,
    T,
}: {
    month: Date;
    selectedDay: Date;
    events: CalendarEvent[];
    onDayPress: (day: Date) => void;
    onPrevMonth: () => void;
    onNextMonth: () => void;
    T: Palette;
}) {
    const eventDays = useMemo(() => {
        const s = new Set<string>();
        events.forEach(e => s.add(`${e.date.getFullYear()}-${e.date.getMonth()}-${e.date.getDate()}`));
        return s;
    }, [events]);

    // Build 6-week grid anchored to the Sunday before the 1st
    const firstOfMonth = new Date(month.getFullYear(), month.getMonth(), 1);
    const startSunday  = new Date(firstOfMonth);
    startSunday.setDate(startSunday.getDate() - firstOfMonth.getDay());

    const gridDays: Date[] = [];
    const cur = new Date(startSunday);
    for (let i = 0; i < 42; i++) {
        gridDays.push(new Date(cur));
        cur.setDate(cur.getDate() + 1);
    }

    // Build rows; drop the last row if it's entirely in the next month
    const weeks: Date[][] = [];
    for (let i = 0; i < 42; i += 7) weeks.push(gridDays.slice(i, i + 7));
    if (weeks[weeks.length - 1].every(d => d.getMonth() !== month.getMonth())) weeks.pop();

    const navLabel = `${MONTH_LABELS[month.getMonth()]} ${month.getFullYear()}`;

    return (
        <View style={monthStyles.container}>
            <View style={monthStyles.navRow}>
                <TouchableOpacity
                    onPress={onPrevMonth}
                    hitSlop={{ top: 10, bottom: 10, left: 16, right: 16 }}>
                    <Icon name="chevron-left" size={24} color={T.icon} />
                </TouchableOpacity>
                <Text style={[monthStyles.navLabel, { color: T.text }]}>{navLabel}</Text>
                <TouchableOpacity
                    onPress={onNextMonth}
                    hitSlop={{ top: 10, bottom: 10, left: 16, right: 16 }}>
                    <Icon name="chevron-right" size={24} color={T.icon} />
                </TouchableOpacity>
            </View>

            {/* Day-of-week headers */}
            <View style={monthStyles.labelRow}>
                {DAY_ABBREVS.map((l, i) => (
                    <Text key={i} style={[monthStyles.dayLabel, { color: T.textSec }]}>{l}</Text>
                ))}
            </View>

            {weeks.map((week, wi) => (
                <View key={wi} style={monthStyles.weekRow}>
                    {week.map((day, di) => {
                        const inMonth  = day.getMonth() === month.getMonth();
                        const sel      = isSameDay(day, selectedDay);
                        const tod      = isSameDay(day, TODAY);
                        const key      = `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
                        const hasEvt   = eventDays.has(key);
                        return (
                            <TouchableOpacity
                                key={di}
                                style={[
                                    monthStyles.dayCell,
                                    sel && { backgroundColor: T.blue },
                                    !sel && tod && { borderWidth: 1.5, borderColor: T.textSec },
                                ]}
                                activeOpacity={0.7}
                                onPress={() => onDayPress(day)}>
                                <Text style={[
                                    monthStyles.dayNum,
                                    { color: sel ? T.accentFg : inMonth ? T.text : T.textDim },
                                ]}>
                                    {day.getDate()}
                                </Text>
                                {/* Always render dot to keep cell height stable */}
                                <View style={[
                                    monthStyles.eventDot,
                                    { backgroundColor: hasEvt && !sel ? (inMonth ? T.textSec : T.textDim) : 'transparent' },
                                ]} />
                            </TouchableOpacity>
                        );
                    })}
                </View>
            ))}
        </View>
    );
}

// ── Next-up hero card ─────────────────────────────────────
function NextUpCard({ event, onToggle, T }: { event: CalendarEvent; onToggle: () => void; T: Palette }) {
    const meta      = getCategoryMeta(event.category);
    const status    = event.status ?? 'not_completed';
    const flagged   = status === 'needs_assistance' || status === 'rescheduled';
    const statusOpt = STATUS_OPTIONS.find(o => o.key === status);
    return (
        <TouchableOpacity
            style={[nextStyles.card, { backgroundColor: T.nextUpBg, borderColor: T.border }]}
            activeOpacity={0.75}
            onPress={onToggle}>
            <View style={[nextStyles.accent, { backgroundColor: meta.color }]} />
            <View style={nextStyles.body}>
                <Text style={[nextStyles.eyebrow, { color: T.textSec }]}>Up Next</Text>
                <Text style={[nextStyles.time, { color: meta.color }]}>{formatTime(event.time)}</Text>
                <Text style={[nextStyles.title, { color: T.text }]} numberOfLines={1}>{event.title}</Text>
                {event.notes ? (
                    <Text style={[nextStyles.notes, { color: T.textSec }]} numberOfLines={1}>{event.notes}</Text>
                ) : null}
                <View style={nextStyles.metaRow}>
                    <View style={[nextStyles.categoryChip, { backgroundColor: meta.color + '18' }]}>
                        <Icon name={meta.icon} size={12} color={meta.color} />
                        <Text style={[nextStyles.categoryTxt, { color: meta.color }]}>{meta.label}</Text>
                    </View>
                    {flagged && statusOpt && (
                        <View style={[nextStyles.categoryChip, { backgroundColor: statusColor(status, T) + '18', marginLeft: 6 }]}>
                            <Icon name={statusOpt.icon} size={12} color={statusColor(status, T)} />
                            <Text style={[nextStyles.categoryTxt, { color: statusColor(status, T) }]}>{statusOpt.label}</Text>
                        </View>
                    )}
                </View>
            </View>
            <View style={nextStyles.checkWrap}>
                <View style={[nextStyles.checkCircle, { borderColor: meta.color }]}>
                    <Icon name="check" size={20} color={meta.color} />
                </View>
                <Text style={[nextStyles.checkHint, { color: T.textSec }]}>Tap to{'\n'}complete</Text>
            </View>
        </TouchableOpacity>
    );
}

function AllDoneCard({ T }: { T: Palette }) {
    return (
        <View style={[nextStyles.card, { backgroundColor: T.nextUpBg, borderColor: T.border }]}>
            <View style={[nextStyles.accent, { backgroundColor: T.green }]} />
            <View style={nextStyles.body}>
                <Icon name="check-circle" size={28} color={T.green} style={{ marginBottom: 6 }} />
                <Text style={[nextStyles.title, { color: T.text }]}>All done!</Text>
                <Text style={[nextStyles.notes, { color: T.textSec }]}>Every task completed for this day.</Text>
            </View>
        </View>
    );
}

// ── Event row ─────────────────────────────────────────────
function EventRow({ event, done, onToggle, onEdit, T, isLast }: {
    event: CalendarEvent;
    done: boolean;
    onToggle: () => void;
    onEdit: () => void;
    T: Palette;
    isLast: boolean;
}) {
    const meta    = getCategoryMeta(event.category);
    const rrLabel = recurrenceLabel(event);
    const status  = done ? 'completed' : (event.status ?? 'not_completed');
    const flagged = !done && (status === 'needs_assistance' || status === 'rescheduled');
    const statusOpt = STATUS_OPTIONS.find(o => o.key === status);
    const visibility = event.visibility ?? 'private';
    const visOpt  = VISIBILITY_OPTIONS.find(o => o.key === visibility)!;
    return (
        <TouchableOpacity
            style={[rowStyles.wrap, !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }]}
            activeOpacity={0.6}
            onPress={onEdit}>
            <View style={rowStyles.timeCol}>
                <Text style={[rowStyles.time, { color: done ? T.textSec : T.text, opacity: done ? 0.5 : 1 }]}>
                    {formatTime(event.time)}
                </Text>
            </View>
            <View style={[rowStyles.iconWrap, { backgroundColor: done ? T.pill : meta.color + '18' }]}>
                <Icon name={meta.icon} size={18} color={done ? T.textSec : meta.color} />
            </View>
            <View style={rowStyles.body}>
                <Text
                    style={[rowStyles.title, { color: done ? T.textSec : T.text }, done && { textDecorationLine: 'line-through' }]}
                    numberOfLines={1}>
                    {event.title}
                </Text>
                <Text style={[rowStyles.sub, { color: T.textSec }]}>
                    {meta.label}
                    {rrLabel ? ` · ${rrLabel}` : ''}
                    {event.location ? ` · ${event.location}` : ''}
                    {event.notes ? ` · ${event.notes}` : ''}
                </Text>
                <View style={rowStyles.pillRow}>
                    <View style={[rowStyles.statusPill, { backgroundColor: T.pill }]}>
                        <Icon name={visOpt.icon} size={11} color={T.textSec} />
                        <Text style={[rowStyles.statusPillTxt, { color: T.textSec }]}>{visOpt.label}</Text>
                    </View>
                    {flagged && statusOpt && (
                        <View style={[rowStyles.statusPill, { backgroundColor: statusColor(status, T) + '18' }]}>
                            <Icon name={statusOpt.icon} size={11} color={statusColor(status, T)} />
                            <Text style={[rowStyles.statusPillTxt, { color: statusColor(status, T) }]}>{statusOpt.label}</Text>
                        </View>
                    )}
                </View>
            </View>
            <TouchableOpacity
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                onPress={onToggle}
                style={rowStyles.toggleBtn}>
                {done
                    ? <Icon name="check-circle" size={22} color={T.green} style={{ opacity: 0.85 }} />
                    : flagged
                        ? <Icon name={statusOpt!.icon} size={20} color={statusColor(status, T)} />
                        : <View style={[rowStyles.openDot, { borderColor: T.textDim }]} />}
            </TouchableOpacity>
            <Icon name="chevron-right" size={18} color={T.textDim} />
        </TouchableOpacity>
    );
}

// ── Event sheet (add or edit) ─────────────────────────────
interface Draft {
    title: string;
    time: Date;
    date: Date;
    location: string;
    podAssistance: PodAssistanceNeed;
    category: RoutineCategory;
    notes: string;
    status: EventStatus;
    visibility: CalendarEventVisibility;
    recurrence: DraftRecurrence;
    days: number[];
}

/** What a card scan understood, used to prefill a new (non-edit) Draft and to show a confidence banner in the sheet. */
interface ScanInfo {
    imageUri: string;
    detected: boolean;
    needsReview: boolean;
    prefill: Partial<Pick<Draft, 'title' | 'time' | 'date' | 'notes' | 'category'>>;
}

function makeDraft(evt: CalendarEvent | null, defaultDate: Date, prefill?: ScanInfo['prefill']): Draft {
    if (evt) {
        let recurrence: DraftRecurrence;
        if (evt.recurrence === 'custom' && !evt.days?.length) {
            recurrence = 'once';
        } else {
            recurrence = evt.recurrence as DraftRecurrence;
        }
        return {
            title:      evt.title,
            time:       timeStrToDate(evt.time),
            date:       new Date(evt.date),
            location:   evt.location ?? '',
            podAssistance: evt.podAssistance ?? 'none',
            category:   evt.category,
            notes:      evt.notes ?? '',
            status:     evt.status ?? 'not_completed',
            visibility: evt.visibility ?? 'private',
            recurrence,
            days:       evt.days ?? [],
        };
    }
    return {
        title:      prefill?.title ?? '',
        time:       prefill?.time ?? new Date(),
        date:       prefill?.date ?? new Date(defaultDate),
        location:   '',
        podAssistance: 'none',
        category:   prefill?.category ?? 'other',
        notes:      prefill?.notes ?? '',
        status:     'not_completed',
        visibility: 'private',
        recurrence: 'once',
        days:       [],
    };
}

function EventSheet({
    visible,
    editingEvent,
    defaultDate,
    scanInfo,
    onClose,
    onSave,
    onDelete,
    onScanCard,
    T,
    insetTop,
    insetBottom,
}: {
    visible: boolean;
    editingEvent: CalendarEvent | null;
    defaultDate: Date;
    scanInfo: ScanInfo | null;
    onClose: () => void;
    onSave: (draft: Draft) => void;
    onDelete?: (id: string) => void;
    onScanCard: () => void;
    T: Palette;
    insetTop: number;
    insetBottom: number;
}) {
    const isEdit = editingEvent !== null;

    const [draft, setDraft] = useState<Draft>(() => makeDraft(editingEvent, defaultDate, scanInfo?.prefill));

    React.useEffect(() => {
        if (visible) setDraft(makeDraft(editingEvent, defaultDate, scanInfo?.prefill));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    const [showTimePicker, setShowTimePicker] = useState(false);
    const [showDatePicker, setShowDatePicker] = useState(false);

    const handleClose = useCallback(() => {
        setShowTimePicker(false);
        setShowDatePicker(false);
        onClose();
    }, [onClose]);

    const handleSave = useCallback(() => {
        if (!draft.title.trim()) return;
        onSave(draft);
        setShowTimePicker(false);
        setShowDatePicker(false);
    }, [draft, onSave]);

    const handleDelete = useCallback(() => {
        if (!editingEvent) return;
        Alert.alert('Delete Event', `Remove "${editingEvent.title}"?`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Delete', style: 'destructive', onPress: () => { onDelete?.(editingEvent.id); handleClose(); } },
        ]);
    }, [editingEvent, onDelete, handleClose]);

    const onDateChange = useCallback((_evt: { nativeEvent: { timestamp: number; utcOffset: number } }, selected?: Date) => {
        if (Platform.OS === 'android') setShowDatePicker(false);
        if (selected) setDraft(d => ({ ...d, date: selected }));
    }, []);

    const onTimeChange = useCallback((_evt: { nativeEvent: { timestamp: number; utcOffset: number } }, selected?: Date) => {
        if (Platform.OS === 'android') setShowTimePicker(false);
        if (selected) setDraft(d => ({ ...d, time: selected }));
    }, []);

    const timeLabel = draft.time.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const dateLabel = isSameDay(draft.date, TODAY)
        ? 'Today'
        : `${DAY_LABELS[draft.date.getDay()]}, ${draft.date.getDate()} ${MONTH_LABELS[draft.date.getMonth()]} ${draft.date.getFullYear()}`;

    return (
        <Modal
            visible={visible}
            animationType="slide"
            onRequestClose={handleClose}>
            <KeyboardAvoidingView
                behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                style={[sheetStyles.kvWrap, { backgroundColor: T.sheet }]}>
                <View style={[sheetStyles.sheet, { backgroundColor: T.sheet, paddingTop: insetTop + 12 }]}>

                    <View style={sheetStyles.sheetHeader}>
                        <Text style={[sheetStyles.sheetTitle, { color: T.text }]}>
                            {isEdit ? 'Edit Event' : 'New Event'}
                        </Text>
                        <View style={sheetStyles.headerRight}>
                            {isEdit && (
                                <TouchableOpacity
                                    onPress={handleDelete}
                                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                                    style={{ marginRight: 14 }}>
                                    <Icon name="delete-outline" size={22} color={T.red} />
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                                <Icon name="close" size={22} color={T.icon} />
                            </TouchableOpacity>
                        </View>
                    </View>

                    <ScrollView
                        // style={{ flex: 1 }}
                        keyboardShouldPersistTaps="handled"
                        showsVerticalScrollIndicator={false}
                        contentInsetAdjustmentBehavior="never"
                        automaticallyAdjustContentInsets={false}
                        contentContainerStyle={{ paddingBottom: insetBottom + 20 }}>

                        {!isEdit && (scanInfo ? (
                            <View style={[sheetStyles.scanBanner, { backgroundColor: T.input, borderColor: T.inputBorder }]}>
                                <Image source={{ uri: scanInfo.imageUri }} style={sheetStyles.scanThumb} resizeMode="cover" />
                                <Text style={[
                                    sheetStyles.scanBannerTxt,
                                    { color: !scanInfo.detected || scanInfo.needsReview ? T.amber : T.green },
                                ]}>
                                    {!scanInfo.detected
                                        ? "Couldn't detect an appointment on this card — check the details below."
                                        : scanInfo.needsReview
                                            ? 'Please double-check the date and time we read from this card.'
                                            : 'Card read successfully — details filled in below.'}
                                </Text>
                            </View>
                        ) : (
                            <>
                                <TouchableOpacity
                                    style={[sheetStyles.scanCardBtn, { backgroundColor: T.input, borderColor: T.inputBorder }]}
                                    activeOpacity={0.7}
                                    onPress={() => { handleClose(); setTimeout(onScanCard, 350); }}>
                                    <View style={[sheetStyles.scanCardIconWrap, { backgroundColor: T.blue }]}>
                                        <Icon name="document-scanner" size={20} color={T.accentFg} />
                                    </View>
                                    <View style={{ flex: 1 }}>
                                        <Text style={[sheetStyles.scanCardTitle, { color: T.text }]}>Scan a Card Instead</Text>
                                        <Text style={[sheetStyles.scanCardSub, { color: T.textSec }]}>
                                            Take a photo of an appointment card and we'll fill this form in for you
                                        </Text>
                                    </View>
                                    <Icon name="chevron-right" size={20} color={T.textDim} />
                                </TouchableOpacity>

                                <View style={sheetStyles.orDividerRow}>
                                    <View style={[sheetStyles.orDividerLine, { backgroundColor: T.border }]} />
                                    <Text style={[sheetStyles.orDividerTxt, { color: T.textSec }]}>OR FILL IN MANUALLY</Text>
                                    <View style={[sheetStyles.orDividerLine, { backgroundColor: T.border }]} />
                                </View>
                            </>
                        ))}

                        {/* Need Pod assistance */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Need Pod assistance</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={sheetStyles.categoryScroll} contentContainerStyle={sheetStyles.categoryRow}>
                            {POD_ASSISTANCE_OPTIONS.map(opt => {
                                const active = draft.podAssistance === opt.key;
                                return (
                                    <TouchableOpacity
                                        key={opt.key}
                                        style={[
                                            sheetStyles.catChip,
                                            active
                                                ? { backgroundColor: T.blue, borderColor: T.blue }
                                                : { backgroundColor: T.input, borderColor: T.inputBorder },
                                        ]}
                                        activeOpacity={0.7}
                                        onPress={() => setDraft(d => ({ ...d, podAssistance: opt.key }))}>
                                        {opt.icon && <Icon name={opt.icon} size={14} color={active ? T.accentFg : T.textSec} />}
                                        <Text style={[sheetStyles.catChipTxt, { color: active ? T.accentFg : T.text }]}>
                                            {opt.label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </ScrollView>

                        {/* Category */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Category</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={sheetStyles.categoryScroll} contentContainerStyle={sheetStyles.categoryRow}>
                            {CATEGORIES.map(cat => {
                                const meta   = CATEGORY_META[cat];
                                const active = draft.category === cat;
                                return (
                                    <TouchableOpacity
                                        key={cat}
                                        style={[
                                            sheetStyles.catChip,
                                            active
                                                ? { backgroundColor: meta.color, borderColor: meta.color }
                                                : { backgroundColor: T.input, borderColor: T.inputBorder },
                                        ]}
                                        activeOpacity={0.7}
                                        onPress={() => setDraft(d => ({ ...d, category: cat }))}>
                                        <Icon name={meta.icon} size={14} color={active ? '#FFF' : meta.color} />
                                        <Text style={[sheetStyles.catChipTxt, { color: active ? '#FFF' : T.text }]}>
                                            {meta.label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </ScrollView>

                        {/* Title */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Title</Text>
                        <TextInput
                            style={[sheetStyles.input, { backgroundColor: T.input, borderColor: T.inputBorder, color: T.text }]}
                            placeholder="e.g. Evening medication"
                            placeholderTextColor={T.placeholder}
                            value={draft.title}
                            onChangeText={v => setDraft(d => ({ ...d, title: v }))}
                            returnKeyType="next"
                        />

                        {/* Date & Time pickers side by side */}
                        <View style={sheetStyles.pickerRow}>
                            <View style={sheetStyles.pickerHalf}>
                                <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>
                                    {draft.recurrence !== 'once' ? 'Start Date' : 'Date'}
                                </Text>
                                <TouchableOpacity
                                    style={[sheetStyles.pickerButton, { backgroundColor: T.input, borderColor: T.inputBorder }]}
                                    activeOpacity={0.7}
                                    onPress={() => { Keyboard.dismiss(); setShowDatePicker(v => !v); setShowTimePicker(false); }}>
                                    <Icon name="calendar-today" size={16} color={T.textSec} />
                                    <Text style={[sheetStyles.pickerButtonTxt, { color: T.text }]} numberOfLines={1}>
                                        {dateLabel}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                            <View style={sheetStyles.pickerHalf}>
                                <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Time</Text>
                                <TouchableOpacity
                                    style={[sheetStyles.pickerButton, { backgroundColor: T.input, borderColor: T.inputBorder }]}
                                    activeOpacity={0.7}
                                    onPress={() => { Keyboard.dismiss(); setShowTimePicker(v => !v); setShowDatePicker(false); }}>
                                    <Icon name="schedule" size={16} color={T.textSec} />
                                    <Text style={[sheetStyles.pickerButtonTxt, { color: T.text }]}>
                                        {timeLabel}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </View>

                        {showDatePicker && (
                            <View style={[sheetStyles.inlinePicker, { backgroundColor: T.pickerBg }]}>
                                <DateTimePicker
                                    value={draft.date}
                                    mode="date"
                                    display="spinner"
                                    onChange={onDateChange}
                                    minimumDate={addDays(TODAY, -30)}
                                    maximumDate={MAX_FUTURE_DATE}
                                    themeVariant={T === DARK ? 'dark' : 'light'}
                                    style={sheetStyles.pickerControl}
                                />
                            </View>
                        )}

                        {showTimePicker && (
                            <View style={[sheetStyles.inlinePicker, { backgroundColor: T.pickerBg }]}>
                                <DateTimePicker
                                    value={draft.time}
                                    mode="time"
                                    display="spinner"
                                    onChange={onTimeChange}
                                    themeVariant={T === DARK ? 'dark' : 'light'}
                                    style={sheetStyles.pickerControl}
                                />
                            </View>
                        )}

                        {/* Location */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>
                            Location <Text style={{ fontWeight: '400' }}>(optional)</Text>
                        </Text>
                        <View style={[sheetStyles.input, sheetStyles.inputWithIcon, { backgroundColor: T.input, borderColor: T.inputBorder }]}>
                            <Icon name="place" size={16} color={T.textSec} />
                            <TextInput
                                style={[sheetStyles.inputInner, { color: T.text }]}
                                placeholder="e.g. Dr. Patel's office, 123 Main St"
                                placeholderTextColor={T.placeholder}
                                value={draft.location}
                                onChangeText={v => setDraft(d => ({ ...d, location: v }))}
                                returnKeyType="next"
                            />
                        </View>

                        {/* Notes */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>
                            Notes <Text style={{ fontWeight: '400' }}>(optional)</Text>
                        </Text>
                        <TextInput
                            style={[sheetStyles.input, { backgroundColor: T.input, borderColor: T.inputBorder, color: T.text }]}
                            placeholder="Dosage, instructions…"
                            placeholderTextColor={T.placeholder}
                            value={draft.notes}
                            onChangeText={v => setDraft(d => ({ ...d, notes: v }))}
                            returnKeyType="done"
                            onSubmitEditing={handleSave}
                        />

                        {/* Status */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Status</Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={sheetStyles.categoryScroll} contentContainerStyle={sheetStyles.categoryRow}>
                            {STATUS_OPTIONS.map(opt => {
                                const active = draft.status === opt.key;
                                const color  = statusColor(opt.key, T);
                                return (
                                    <TouchableOpacity
                                        key={opt.key}
                                        style={[
                                            sheetStyles.catChip,
                                            active
                                                ? { backgroundColor: color, borderColor: color }
                                                : { backgroundColor: T.input, borderColor: T.inputBorder },
                                        ]}
                                        activeOpacity={0.7}
                                        onPress={() => setDraft(d => ({ ...d, status: opt.key }))}>
                                        <Icon name={opt.icon} size={14} color={active ? '#FFF' : color} />
                                        <Text style={[sheetStyles.catChipTxt, { color: active ? '#FFF' : T.text }]}>
                                            {opt.label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </ScrollView>

                        {/* Visibility */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Visibility</Text>
                        <View style={[sheetStyles.categoryRow, { marginBottom: 8 }]}>
                            {VISIBILITY_OPTIONS.map(opt => {
                                const active = draft.visibility === opt.key;
                                return (
                                    <TouchableOpacity
                                        key={opt.key}
                                        style={[
                                            sheetStyles.catChip,
                                            active
                                                ? { backgroundColor: T.blue, borderColor: T.blue }
                                                : { backgroundColor: T.input, borderColor: T.inputBorder },
                                        ]}
                                        activeOpacity={0.7}
                                        onPress={() => setDraft(d => ({ ...d, visibility: opt.key }))}>
                                        <Icon name={opt.icon} size={14} color={active ? T.accentFg : T.textSec} />
                                        <Text style={[sheetStyles.catChipTxt, { color: active ? T.accentFg : T.text }]}>
                                            {opt.label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </View>
                        <Text style={[sheetStyles.visibilityHint, { color: T.textSec }]}>
                            {VISIBILITY_OPTIONS.find(o => o.key === draft.visibility)?.hint}
                        </Text>

                        {/* Repeat */}
                        <Text style={[sheetStyles.fieldLabel, { color: T.textSec }]}>Repeat</Text>
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            style={sheetStyles.categoryScroll}
                            contentContainerStyle={sheetStyles.categoryRow}>
                            {RECURRENCE_OPTIONS.map(opt => {
                                const active = draft.recurrence === opt.key;
                                return (
                                    <TouchableOpacity
                                        key={opt.key}
                                        style={[
                                            sheetStyles.catChip,
                                            active
                                                ? { backgroundColor: T.blue, borderColor: T.blue }
                                                : { backgroundColor: T.input, borderColor: T.inputBorder },
                                        ]}
                                        activeOpacity={0.7}
                                        onPress={() => setDraft(d => ({
                                            ...d,
                                            recurrence: opt.key,
                                            days: opt.key !== 'custom' ? [] : d.days,
                                        }))}>
                                        <Text style={[sheetStyles.catChipTxt, { color: active ? T.accentFg : T.text }]}>
                                            {opt.label}
                                        </Text>
                                    </TouchableOpacity>
                                );
                            })}
                        </ScrollView>

                        {/* Custom day-of-week picker */}
                        {draft.recurrence === 'custom' && (
                            <View style={sheetStyles.dayPickerRow}>
                                {DAY_ABBREVS.map((lbl, idx) => {
                                    const active = draft.days.includes(idx);
                                    return (
                                        <TouchableOpacity
                                            key={idx}
                                            style={[
                                                sheetStyles.dayPickerCell,
                                                active
                                                    ? { backgroundColor: T.blue }
                                                    : { backgroundColor: T.input, borderColor: T.inputBorder, borderWidth: 1 },
                                            ]}
                                            activeOpacity={0.7}
                                            onPress={() => setDraft(d => ({
                                                ...d,
                                                days: d.days.includes(idx)
                                                    ? d.days.filter(x => x !== idx)
                                                    : [...d.days, idx].sort((a, b) => a - b),
                                            }))}>
                                            <Text style={[sheetStyles.dayPickerTxt, { color: active ? T.accentFg : T.text }]}>
                                                {lbl}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        )}

                        {/* Actions */}
                        <View style={sheetStyles.actionRow}>
                            <TouchableOpacity
                                style={[sheetStyles.btnSecondary, { borderColor: T.inputBorder }]}
                                activeOpacity={0.7}
                                onPress={handleClose}>
                                <Text style={[sheetStyles.btnSecTxt, { color: T.text }]}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[sheetStyles.btnPrimary, { backgroundColor: T.blue, opacity: draft.title.trim() ? 1 : 0.4 }]}
                                activeOpacity={0.8}
                                onPress={handleSave}>
                                <Text style={[sheetStyles.btnPriTxt, { color: T.accentFg }]}>
                                    {isEdit ? 'Save Changes' : 'Save Event'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                    </ScrollView>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

// ── Search ────────────────────────────────────────────────
interface DateGroup {
    key: string;
    date: Date;
    items: CalendarEvent[];
}

const LIST_PAGE_SIZE = 10;

function dateGroupKey(date: Date): string {
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** Groups events by calendar date, each group's items sorted by time, groups sorted chronologically. */
function groupEventsByDate(events: CalendarEvent[]): DateGroup[] {
    const byDate = new Map<string, DateGroup>();
    for (const e of events) {
        const key = dateGroupKey(e.date);
        let group = byDate.get(key);
        if (!group) {
            group = { key, date: e.date, items: [] };
            byDate.set(key, group);
        }
        group.items.push(e);
    }
    const groups = Array.from(byDate.values());
    groups.forEach(g => g.items.sort((a, b) => a.time.localeCompare(b.time)));
    groups.sort((a, b) => a.date.getTime() - b.date.getTime());
    return groups;
}

function buildSearchGroups(events: CalendarEvent[], text: string, categories: Set<RoutineCategory>): DateGroup[] {
    const q = text.trim().toLowerCase();
    const matches = events.filter(e => {
        if (categories.size > 0 && !categories.has(e.category)) return false;
        if (!q) return true;
        const haystack = [e.title, e.notes, e.location, getCategoryMeta(e.category).label]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return haystack.includes(q);
    });
    return groupEventsByDate(matches);
}

function dateGroupLabel(date: Date): string {
    if (isSameDay(date, TODAY)) return 'Today';
    return `${DAY_LABELS[date.getDay()]}, ${date.getDate()} ${MONTH_LABELS[date.getMonth()]} ${date.getFullYear()}`;
}

function CalendarSearchModal({
    visible,
    events,
    onClose,
    onSelectEvent,
    T,
    insetTop,
    insetBottom,
}: {
    visible: boolean;
    events: CalendarEvent[];
    onClose: () => void;
    onSelectEvent: (event: CalendarEvent) => void;
    T: Palette;
    insetTop: number;
    insetBottom: number;
}) {
    const [text, setText]             = useState('');
    const [categories, setCategories] = useState<Set<RoutineCategory>>(new Set());
    const [page, setPage]             = useState(1);

    React.useEffect(() => {
        if (visible) { setText(''); setCategories(new Set()); setPage(1); }
    }, [visible]);

    const groups        = useMemo(() => buildSearchGroups(events, text, categories), [events, text, categories]);
    const visibleGroups  = useMemo(() => groups.slice(0, page * LIST_PAGE_SIZE), [groups, page]);
    const hasMore        = visibleGroups.length < groups.length;
    const hasFilter       = text.trim().length > 0 || categories.size > 0;

    const toggleCategory = useCallback((cat: RoutineCategory) => {
        setPage(1);
        setCategories(prev => {
            const next = new Set(prev);
            if (next.has(cat)) { next.delete(cat); } else { next.add(cat); }
            return next;
        });
    }, []);

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
            <View style={[searchStyles.root, { backgroundColor: T.bg, paddingTop: insetTop }]}>
                <View style={searchStyles.headerWrap}>
                    <View style={searchStyles.headerRow}>
                        <TouchableOpacity hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={onClose}>
                            <Icon name="arrow-back" size={24} color={T.icon} />
                        </TouchableOpacity>
                        <View style={[searchStyles.inputWrap, { backgroundColor: T.input, borderColor: T.inputBorder }]}>
                            <Icon name="search" size={18} color={T.textSec} />
                            <TextInput
                                style={[searchStyles.input, { color: T.text }]}
                                placeholder="Search events by title or notes…"
                                placeholderTextColor={T.placeholder}
                                value={text}
                                onChangeText={v => { setText(v); setPage(1); }}
                                autoFocus
                                returnKeyType="search"
                            />
                            {text.length > 0 && (
                                <TouchableOpacity onPress={() => setText('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                    <Icon name="close" size={16} color={T.textSec} />
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>

                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentInsetAdjustmentBehavior="never"
                        automaticallyAdjustContentInsets={false}
                        style={searchStyles.catScroll}
                        contentContainerStyle={searchStyles.catRow}>
                        {CATEGORIES.map(cat => {
                            const meta   = CATEGORY_META[cat];
                            const active = categories.has(cat);
                            return (
                                <TouchableOpacity
                                    key={cat}
                                    style={[
                                        searchStyles.catChip,
                                        active
                                            ? { backgroundColor: meta.color, borderColor: meta.color }
                                            : { backgroundColor: T.input, borderColor: T.inputBorder },
                                    ]}
                                    activeOpacity={0.7}
                                    onPress={() => toggleCategory(cat)}>
                                    <Icon name={meta.icon} size={13} color={active ? '#FFF' : meta.color} />
                                    <Text style={[searchStyles.catChipTxt, { color: active ? '#FFF' : T.text }]}>{meta.label}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                </View>

                <ScrollView
                    style={searchStyles.results}
                    contentInsetAdjustmentBehavior="never"
                    automaticallyAdjustContentInsets={false}
                    contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insetBottom + 24, paddingTop: 8 }}
                    showsVerticalScrollIndicator={false}
                    onScroll={({ nativeEvent }) => {
                        const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
                        if (hasMore && layoutMeasurement.height + contentOffset.y >= contentSize.height - 200) {
                            setPage(p => p + 1);
                        }
                    }}
                    scrollEventThrottle={200}>
                    {visibleGroups.length === 0 ? (
                        <View style={searchStyles.empty}>
                            <Icon name="event-busy" size={32} color={T.textDim} />
                            <Text style={[searchStyles.emptyTxt, { color: T.textSec }]}>
                                {hasFilter ? 'No matching events' : 'Type to search events, or filter by category'}
                            </Text>
                        </View>
                    ) : visibleGroups.map(group => (
                        <View key={group.key} style={searchStyles.group}>
                            <Text style={[searchStyles.groupLabel, { color: T.textSec }]}>{dateGroupLabel(group.date)}</Text>
                            <View style={[searchStyles.groupCard, { borderColor: T.border }]}>
                                {group.items.map((ev, i) => {
                                    const meta = getCategoryMeta(ev.category);
                                    const visOpt = VISIBILITY_OPTIONS.find(o => o.key === (ev.visibility ?? 'private'))!;
                                    return (
                                        <TouchableOpacity
                                            key={ev.id}
                                            style={[
                                                searchStyles.resultRow,
                                                i !== group.items.length - 1 && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border },
                                            ]}
                                            activeOpacity={0.6}
                                            onPress={() => onSelectEvent(ev)}>
                                            <View style={[searchStyles.resultIcon, { backgroundColor: meta.color + '18' }]}>
                                                <Icon name={meta.icon} size={16} color={meta.color} />
                                            </View>
                                            <View style={{ flex: 1 }}>
                                                <Text style={[searchStyles.resultTitle, { color: T.text }]} numberOfLines={1}>{ev.title}</Text>
                                                <Text style={[searchStyles.resultSub, { color: T.textSec }]} numberOfLines={1}>
                                                    {formatTime(ev.time)} · {meta.label}{ev.location ? ` · ${ev.location}` : ''}
                                                </Text>
                                                <View style={[rowStyles.statusPill, { backgroundColor: T.pill, marginTop: 5 }]}>
                                                    <Icon name={visOpt.icon} size={11} color={T.textSec} />
                                                    <Text style={[rowStyles.statusPillTxt, { color: T.textSec }]}>{visOpt.label}</Text>
                                                </View>
                                            </View>
                                            <Icon name="chevron-right" size={18} color={T.textDim} />
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </View>
                    ))}
                    {hasMore && <ActivityIndicator size="small" color={T.textSec} style={{ marginTop: 12 }} />}
                </ScrollView>
            </View>
        </Modal>
    );
}

// ── Screen ────────────────────────────────────────────────
export default function CalendarScreen({ navigation }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;

    const { authState } = useAuth();
    const {
        events, isLoading, completedIds, toggleEvent, addEvent, updateEvent, deleteEvent, loadMonth, newEventId,
        todayEvents, nextTodayEvent,
    } = useRoutine();
    console.log('[Calendar] events:', events);
    const [sheetVisible, setSheetVisible]         = useState(false);
    const [editingEvent, setEditingEvent]         = useState<CalendarEvent | null>(null);
    const [monthGridVisible, setMonthGridVisible] = useState(false);
    const [calendarMonth, setCalendarMonth]       = useState<Date>(
        () => new Date(TODAY.getFullYear(), TODAY.getMonth(), 1),
    );
    const [searchVisible, setSearchVisible]       = useState(false);
    const [page, setPage]                         = useState(1);
    const [scanning, setScanning]                 = useState(false);
    const [scanImageUri, setScanImageUri]         = useState<string | null>(null);
    const [scanInfo, setScanInfo]                 = useState<ScanInfo | null>(null);

    const mainScrollRef      = useRef<ScrollView>(null);
    const groupOffsetsRef    = useRef<Record<string, number>>({});
    const pendingScrollKeyRef = useRef<string | null>(null);

    React.useEffect(() => { loadMonth(calendarMonth); }, [calendarMonth, loadMonth]);

    // Search should cover historical, today, and future events, not just the
    // currently-viewed month — widen the loaded range once the search opens.
    React.useEffect(() => {
        if (!searchVisible) return;
        for (let i = -6; i <= 6; i++) {
            loadMonth(new Date(TODAY.getFullYear(), TODAY.getMonth() + i, 1));
        }
    }, [searchVisible, loadMonth]);

    // This is a medical/appointment calendar, not a day-to-day one — most days
    // have nothing on them. So the main view is a flat, chronological feed of
    // everything from today forward (like the search results list), rather
    // than a single selected day that's usually empty.
    const upcomingGroups = useMemo(() => {
        const startOfToday = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate());
        return groupEventsByDate(events.filter(e => e.date >= startOfToday));
    }, [events]);

    const visibleGroups = useMemo(() => upcomingGroups.slice(0, page * LIST_PAGE_SIZE), [upcomingGroups, page]);
    const hasMore        = visibleGroups.length < upcomingGroups.length;

    // Jumps the flat list to a given date's group. Past dates aren't in the
    // upcoming-only feed, so those open Search instead, which already covers
    // full history.
    const scrollToDate = useCallback((date: Date) => {
        const startOfToday = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate());
        setMonthGridVisible(false);
        if (date < startOfToday) {
            setSearchVisible(true);
            return;
        }
        loadMonth(new Date(date.getFullYear(), date.getMonth(), 1));
        const key = dateGroupKey(date);
        const idx = upcomingGroups.findIndex(g => g.key === key);
        if (idx === -1) return;

        const neededPage = Math.ceil((idx + 1) / LIST_PAGE_SIZE);
        const cachedY = groupOffsetsRef.current[key];
        if (cachedY != null && neededPage <= page) {
            mainScrollRef.current?.scrollTo({ y: Math.max(cachedY - 8, 0), animated: true });
        } else {
            pendingScrollKeyRef.current = key;
            setPage(p => Math.max(p, neededPage));
        }
    }, [upcomingGroups, page, loadMonth]);

    const handleSelectSearchResult = useCallback((ev: CalendarEvent) => {
        setSearchVisible(false);
        scrollToDate(ev.date);
    }, [scrollToDate]);

    // Uploads the photo (which also triggers server-side OCR on the wallet
    // endpoint), reads back whatever appointment info it found, and opens the
    // New Event sheet pre-filled with it rather than a separate review screen.
    const runCardScan = useCallback(async (uri: string) => {
        setScanImageUri(uri);
        setScanning(true);
        try {
            const doc = await uploadWalletDoc({
                title: 'Scanned card',
                tags: ['id_insurance'],
                cardType: 'business_card',
                fileUri: uri,
                filename: `card-${Date.now()}.jpg`,
                contentType: 'image/jpeg',
                // Deliberately no ocrText — Gemini reads the image directly server-side;
                // on-device OCR mangles handwritten appointment slips.
            });
            if (!doc) throw new Error('wallet upload failed');

            const resolved = doc.ocr_status === 'pending' ? await pollWalletDocUntilParsed(doc.id) : doc;
            if (!resolved) throw new Error('OCR did not resolve');

            const fields      = resolved.card_fields;
            const appt        = fields?.appointment;
            const provider    = fields?.provider_name ?? '';
            const parsedDate  = parseAppointmentDate(appt?.date ?? null, appt?.time ?? null, appt?.datetime_local ?? null);

            setScanInfo({
                imageUri: uri,
                detected: !!parsedDate,
                needsReview: appt?.confidence === 'needs_review',
                prefill: {
                    title: provider ? `Appointment — ${provider}` : '',
                    notes: appt?.raw_note ?? '',
                    category: 'health_medical',
                    ...(parsedDate ? { date: parsedDate, time: parsedDate } : {}),
                },
            });
            setEditingEvent(null);
            setSheetVisible(true);
        } catch (e) {
            console.warn('[Calendar] card scan failed:', e);
            Alert.alert('Could not read card', 'Something went wrong reading this card. Please try again.');
        } finally {
            setScanning(false);
        }
    }, []);

    const handleScanCard = useCallback(() => {
        Alert.alert(
            'Add from Photo',
            "Scan an appointment card or reminder slip and we'll fill in the event for you.",
            [
                {
                    text: 'Take Photo',
                    onPress: async () => {
                        const result = await launchCamera({ mediaType: 'photo', quality: 0.8, maxWidth: 1600, maxHeight: 1600 });
                        const uri = result.assets?.[0]?.uri;
                        if (!result.didCancel && uri) runCardScan(uri);
                    },
                },
                {
                    text: 'Choose from Library',
                    onPress: async () => {
                        const result = await launchImageLibrary({ mediaType: 'photo', quality: 0.8, maxWidth: 1600, maxHeight: 1600 });
                        const uri = result.assets?.[0]?.uri;
                        if (!result.didCancel && uri) runCardScan(uri);
                    },
                },
                { text: 'Cancel', style: 'cancel' },
            ],
        );
    }, [runCardScan]);

    const openAdd  = useCallback(() => { setEditingEvent(null); setScanInfo(null); setSheetVisible(true); }, []);
    const openEdit = useCallback((ev: CalendarEvent) => { setEditingEvent(ev); setScanInfo(null); setSheetVisible(true); }, []);
    const closeSheet = useCallback(() => { setSheetVisible(false); setScanInfo(null); setScanImageUri(null); }, []);

    const handleSave = useCallback((draft: Draft) => {
        const timeStr   = dateToTimeStr(draft.time);
        const recurrence: CalendarEvent['recurrence'] = draft.recurrence === 'once' ? 'custom' : draft.recurrence;
        const days      = draft.recurrence === 'custom' ? draft.days : undefined;
        const eventDate = new Date(draft.date);
        const location  = draft.location.trim() || undefined;
        const eventId   = editingEvent?.id ?? newEventId();

        const previousAssistance = editingEvent?.podAssistance ?? 'none';
        if (draft.podAssistance !== 'none' && draft.podAssistance !== previousAssistance) {
            requestPodAssistance({
                assistanceType: draft.podAssistance as ActivePodAssistance,
                eventId,
                eventTitle: draft.title.trim(),
                eventDate,
                eventTime: timeStr,
                requesterName: authState.responderProfile?.name ?? 'They',
            }).catch(e => console.warn('[Calendar] requestPodAssistance failed:', e));
        }

        if (editingEvent) {
            updateEvent(editingEvent.id, {
                title:      draft.title.trim(),
                time:       timeStr,
                date:       eventDate,
                location,
                category:   draft.category,
                notes:      draft.notes.trim() || undefined,
                status:     draft.status,
                podAssistance: draft.podAssistance,
                visibility: draft.visibility,
                recurrence,
                days,
            });
        } else {
            addEvent({
                id:         eventId,
                title:      draft.title.trim(),
                time:       timeStr,
                category:   draft.category,
                recurrence,
                days,
                notes:      draft.notes.trim() || undefined,
                location,
                status:     draft.status,
                podAssistance: draft.podAssistance,
                visibility: draft.visibility,
                completed:  draft.status === 'completed',
                date:       eventDate,
            });
        }
        setSheetVisible(false);
        setScanInfo(null);
        setScanImageUri(null);
    }, [editingEvent, addEvent, updateEvent, newEventId, authState.responderProfile?.name]);

    return (
        <SafeAreaView style={[scStyles.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar barStyle={mode === 'light' ? 'dark-content' : 'light-content'} backgroundColor={T.bg} />

            {/* ── Header ──────────────────────────────── */}
            <View style={scStyles.header}>
                <TouchableOpacity hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => navigation.goBack()}>
                    <Icon name="arrow-back" size={24} color={T.icon} />
                </TouchableOpacity>
                <View style={scStyles.headerMid}>
                    <Text style={[scStyles.headerTitle, { color: T.text }]}>Calendar</Text>
                    {!monthGridVisible && (
                        <Text style={[scStyles.headerSub, { color: T.textSec }]}>Today &amp; upcoming</Text>
                    )}
                </View>
                <TouchableOpacity hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => setSearchVisible(true)} style={{ marginRight: 18 }}>
                    <Icon name="search" size={22} color={T.icon} />
                </TouchableOpacity>
                <TouchableOpacity hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => setMonthGridVisible(v => !v)}>
                    <Icon name={monthGridVisible ? 'expand-less' : 'calendar-view-month'} size={22} color={T.icon} />
                </TouchableOpacity>
            </View>

            {/* ── Month grid (optional date picker) ────── */}
            {monthGridVisible && (
                <View style={[scStyles.monthContainer, { borderBottomColor: T.border }]}>
                    <MonthGrid
                        month={calendarMonth}
                        selectedDay={TODAY}
                        events={events}
                        onDayPress={scrollToDate}
                        onPrevMonth={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() - 1, 1))}
                        onNextMonth={() => setCalendarMonth(m => new Date(m.getFullYear(), m.getMonth() + 1, 1))}
                        T={T}
                    />
                    <Text style={[scStyles.monthHint, { color: T.textSec }]}>
                        Tap a date to jump to it below — past dates open Search.
                    </Text>
                </View>
            )}

            {/* ── Events feed ───────────────────────────── */}
            <ScrollView
                ref={mainScrollRef}
                style={{ flex: 1 }}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustContentInsets={false}
                contentContainerStyle={[scStyles.scroll, { paddingBottom: insets.bottom + 100 }]}
                showsVerticalScrollIndicator={false}
                onScroll={({ nativeEvent }) => {
                    const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
                    if (hasMore && layoutMeasurement.height + contentOffset.y >= contentSize.height - 200) {
                        setPage(p => p + 1);
                    }
                }}
                scrollEventThrottle={200}>

                {isLoading ? (
                    <View style={scStyles.empty}>
                        <ActivityIndicator size="large" color={T.textSec} />
                    </View>
                ) : (
                    <>
                        {nextTodayEvent
                            ? <NextUpCard event={nextTodayEvent} onToggle={() => toggleEvent(nextTodayEvent.id)} T={T} />
                            : todayEvents.length > 0
                                ? <AllDoneCard T={T} />
                                : null}

                        {visibleGroups.length === 0 ? (
                            <View style={scStyles.empty}>
                                <Icon name="event-note" size={36} color={T.textDim} />
                                <Text style={[scStyles.emptyTxt, { color: T.textSec }]}>No upcoming events</Text>
                            </View>
                        ) : visibleGroups.map(group => (
                            <View
                                key={group.key}
                                style={scStyles.group}
                                onLayout={e => {
                                    groupOffsetsRef.current[group.key] = e.nativeEvent.layout.y;
                                    if (pendingScrollKeyRef.current === group.key) {
                                        pendingScrollKeyRef.current = null;
                                        mainScrollRef.current?.scrollTo({ y: Math.max(e.nativeEvent.layout.y - 8, 0), animated: true });
                                    }
                                }}>
                                <Text style={[scStyles.groupLabel, { color: T.textSec }]}>{dateGroupLabel(group.date)}</Text>
                                <View style={[scStyles.card, { borderColor: T.border }]}>
                                    {group.items.map((ev, i) => (
                                        <EventRow
                                            key={ev.id}
                                            event={ev}
                                            done={completedIds.has(ev.id)}
                                            onToggle={() => toggleEvent(ev.id)}
                                            onEdit={() => openEdit(ev)}
                                            T={T}
                                            isLast={i === group.items.length - 1}
                                        />
                                    ))}
                                </View>
                            </View>
                        ))}
                        {hasMore && <ActivityIndicator size="small" color={T.textSec} style={{ marginTop: 12 }} />}
                    </>
                )}

            </ScrollView>

            {/* ── Add event FAB ────────────────────────── */}
            <TouchableOpacity
                style={[scStyles.fab, { bottom: insets.bottom + 24, backgroundColor: T.addButton, borderColor: T.border }]}
                activeOpacity={0.75}
                onPress={openAdd}>
                <Icon name="add" size={20} color={T.text} />
                <Text style={[scStyles.fabTxt, { color: T.text }]}>Add Event</Text>
            </TouchableOpacity>

            {/* ── Event sheet ─────────────────────────── */}
            <EventSheet
                visible={sheetVisible}
                editingEvent={editingEvent}
                defaultDate={TODAY}
                scanInfo={scanInfo}
                onClose={closeSheet}
                onSave={handleSave}
                onDelete={deleteEvent}
                onScanCard={handleScanCard}
                T={T}
                insetTop={insets.top}
                insetBottom={insets.bottom}
            />

            {/* ── Search ───────────────────────────────── */}
            <CalendarSearchModal
                visible={searchVisible}
                events={events}
                onClose={() => setSearchVisible(false)}
                onSelectEvent={handleSelectSearchResult}
                T={T}
                insetTop={insets.top}
                insetBottom={insets.bottom}
            />

            {/* ── Picture-to-event scan (in progress) ───── */}
            <Modal visible={scanning} animationType="fade" transparent>
                <View style={scanStyles.overlayRoot}>
                    <View style={[scanStyles.card, { backgroundColor: T.sheet }]}>
                        {scanImageUri && <Image source={{ uri: scanImageUri }} style={scanStyles.thumb} resizeMode="cover" />}
                        <ActivityIndicator size="large" color={T.textSec} style={{ marginTop: 12 }} />
                        <Text style={[scanStyles.statusTxt, { color: T.textSec }]}>Reading the card…</Text>
                    </View>
                </View>
            </Modal>
        </SafeAreaView>
    );
}

// ── Styles ────────────────────────────────────────────────
const scStyles = StyleSheet.create({
    root:   { flex: 1 },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 20,
        paddingTop: 10,
        paddingBottom: 14,
        gap: 14,
    },
    headerMid:      { flex: 1 },
    headerTitle:    { fontSize: 19, fontWeight: '700' },
    headerSub:      { fontSize: 12, marginTop: 2 },
    monthContainer: {
        borderBottomWidth: StyleSheet.hairlineWidth,
        paddingBottom: 8,
    },
    monthHint: { fontSize: 12, textAlign: 'center', paddingBottom: 10 },
    scroll: { paddingHorizontal: 16, paddingTop: 12, gap: 12 },
    group:      { gap: 8 },
    groupLabel: { fontSize: 13, fontWeight: '700', marginLeft: 2 },
    card: {
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    empty: {
        alignItems: 'center',
        gap: 14,
        paddingTop: 72,
    },
    emptyTxt:    { fontSize: 15, fontWeight: '500' },
    fab: {
        position: 'absolute',
        right: 20,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 20,
        paddingVertical: 14,
        borderRadius: 100,
        borderWidth: StyleSheet.hairlineWidth,
    },
    fabTxt: { fontSize: 15, fontWeight: '700' },
});

const monthStyles = StyleSheet.create({
    container: {
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 4,
    },
    navRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 10,
        paddingHorizontal: 2,
    },
    navLabel:  { fontSize: 15, fontWeight: '700' },
    labelRow:  { flexDirection: 'row', marginBottom: 4 },
    dayLabel:  { flex: 1, textAlign: 'center', fontSize: 11, fontWeight: '600' },
    weekRow:   { flexDirection: 'row', marginBottom: 2 },
    dayCell: {
        flex: 1,
        aspectRatio: 1,
        borderRadius: 100,
        alignItems: 'center',
        justifyContent: 'center',
        paddingTop: 2,
    },
    dayNum:    { fontSize: 13, fontWeight: '600', lineHeight: 16 },
    eventDot:  { width: 4, height: 4, borderRadius: 2, marginTop: 1 },
});

const nextStyles = StyleSheet.create({
    card: {
        flexDirection: 'row',
        borderRadius: 18,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
        minHeight: 110,
    },
    accent: { width: 4 },
    body: {
        flex: 1,
        paddingHorizontal: 16,
        paddingVertical: 16,
        justifyContent: 'center',
    },
    eyebrow:      { fontSize: 11, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 },
    time:         { fontSize: 22, fontWeight: '800', letterSpacing: -0.5, marginBottom: 2 },
    title:        { fontSize: 17, fontWeight: '700', marginBottom: 2 },
    notes:        { fontSize: 13 },
    metaRow:      { flexDirection: 'row', marginTop: 8 },
    categoryChip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 3 },
    categoryTxt:  { fontSize: 11, fontWeight: '600' },
    checkWrap:    { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, gap: 6 },
    checkCircle:  { width: 40, height: 40, borderRadius: 20, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
    checkHint:    { fontSize: 10, fontWeight: '500', textAlign: 'center' },
});

const rowStyles = StyleSheet.create({
    wrap: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        gap: 12,
    },
    timeCol:  { width: 64 },
    time:     { fontSize: 13, fontWeight: '600' },
    iconWrap: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    body:     { flex: 1 },
    title:    { fontSize: 15, fontWeight: '600', flexShrink: 1 },
    sub:      { fontSize: 12, marginTop: 2 },
    openDot:  { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
    toggleBtn: { padding: 2 },
    pillRow:  { flexDirection: 'row', gap: 6, marginTop: 5 },
    statusPill: {
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 4,
        borderRadius: 20,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    statusPillTxt: { fontSize: 11, fontWeight: '600' },
});

const sheetStyles = StyleSheet.create({
    kvWrap: {
        flex: 1,
    },
    sheet: {
        flex: 1,
        paddingHorizontal: 20,
    },
    sheetHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 22,
    },
    headerRight:   { flexDirection: 'row', alignItems: 'center' },
    sheetTitle:    { fontSize: 19, fontWeight: '700' },
    scanCardBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: 1,
        padding: 12,
        marginBottom: 16,
    },
    scanCardIconWrap: {
        width: 40,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scanCardTitle: { fontSize: 15, fontWeight: '700' },
    scanCardSub:   { fontSize: 12, marginTop: 2 },
    scanBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 14,
        borderWidth: 1,
        padding: 12,
        marginBottom: 16,
    },
    scanThumb:     { width: 48, height: 48, borderRadius: 10 },
    scanBannerTxt: { flex: 1, fontSize: 13, fontWeight: '600' },
    orDividerRow:  { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 },
    orDividerLine: { flex: 1, height: StyleSheet.hairlineWidth },
    orDividerTxt:  { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
    fieldLabel:    { fontSize: 12, fontWeight: '600', letterSpacing: 0.3, marginBottom: 8 },
    input: {
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 13,
        fontSize: 15,
        marginBottom: 16,
    },
    inputWithIcon: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingVertical: 0,
    },
    inputInner: {
        flex: 1,
        fontSize: 15,
        paddingVertical: 13,
    },
    // Explicit height (rather than letting the row shrink-wrap) keeps this from
    // being under-measured on first layout inside the parent ScrollView, which
    // otherwise clips the chips vertically and throws off their touch hit area.
    categoryScroll: { marginBottom: 16, height: 44 },
    categoryRow:   { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 2 },
    catChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 100,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 8,
        minHeight: 36,
    },
    catChipTxt:    { fontSize: 13, fontWeight: '600' },
    visibilityHint: { fontSize: 12, marginTop: -4, marginBottom: 16 },
    pickerRow:     { flexDirection: 'row', gap: 10, marginBottom: 16 },
    pickerHalf:    { flex: 1 },
    pickerButton: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 13,
    },
    pickerButtonTxt: { fontSize: 14, fontWeight: '500', flex: 1 },
    inlinePicker: {
        borderRadius: 14,
        marginBottom: 16,
        height: 200,
    },
    pickerControl: {
        height: 200,
        width: '100%',
    },
    dayPickerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 6,
        marginBottom: 16,
    },
    dayPickerCell: {
        flex: 1,
        aspectRatio: 1,
        borderRadius: 100,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dayPickerTxt:  { fontSize: 13, fontWeight: '700' },
    actionRow:     { flexDirection: 'row', gap: 10, marginTop: 4 },
    btnSecondary: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 100,
        borderWidth: 1,
        paddingVertical: 15,
    },
    btnSecTxt:     { fontSize: 15, fontWeight: '700' },
    btnPrimary: {
        flex: 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 100,
        paddingVertical: 15,
    },
    btnPriTxt:     { color: '#FFF', fontSize: 15, fontWeight: '700' },
});

const searchStyles = StyleSheet.create({
    // flex: 1 fills the full Modal (fixing the white-backdrop-below-content
    // issue) while keeping children packed at the top — minHeight caused Yoga
    // to spread header/filters/results apart instead of stacking them.
    root: { flex: 1 },
    // The category row is nested inside this same wrapper (as a sibling below
    // headerRow) rather than as its own top-level sibling of root — three
    // flex-column siblings under root (header / catScroll / results) caused
    // Yoga to spread them apart with large gaps instead of packing them at
    // the top; nesting sidesteps it.
    headerWrap: {
        paddingTop: 10,
        paddingBottom: 12,
    },
    headerRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 20,
        marginBottom: 10,
    },
    inputWrap: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
    },
    input: {
        flex: 1,
        fontSize: 15,
        paddingVertical: 12,
    },
    catScroll: { marginBottom: 8, height: 40 },
    catRow:    { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20 },
    catChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 100,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 4,
        minHeight: 32,
    },
    catChipTxt: { fontSize: 13, fontWeight: '600' },
    // flex: 1 so this is a properly bounded, top-anchored scroll region instead
    // of an ambiguously-sized child sharing space with its siblings.
    results: { flex: 1 },
    empty: {
        alignItems: 'center',
        gap: 12,
        marginTop: 72,
    },
    emptyTxt: { fontSize: 14, fontWeight: '500', textAlign: 'center' },
    group:    { marginBottom: 18 },
    groupLabel: { fontSize: 13, fontWeight: '700', marginBottom: 8, marginLeft: 2 },
    groupCard: {
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
    },
    resultRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        paddingVertical: 12,
        gap: 12,
    },
    resultIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    resultTitle: { fontSize: 14, fontWeight: '600' },
    resultSub:   { fontSize: 12, marginTop: 2 },
});

const scanStyles = StyleSheet.create({
    overlayRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)' },
    card: {
        width: 220,
        borderRadius: 18,
        alignItems: 'center',
        paddingVertical: 24,
        paddingHorizontal: 20,
    },
    thumb:     { width: 120, height: 80, borderRadius: 12 },
    statusTxt: { fontSize: 14, marginTop: 4, textAlign: 'center' },
});
