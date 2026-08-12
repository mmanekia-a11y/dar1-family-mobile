import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    StatusBar,
    FlatList,
    TextInput,
    KeyboardAvoidingView,
    Platform,
    ActivityIndicator,
    Image,
    Alert,
    Modal,
    ScrollView,
    useWindowDimensions,
    Animated,
    Share,
    PermissionsAndroid,
} from 'react-native';
import RNFS from 'react-native-fs';
import Pdf from 'react-native-pdf';
import Video from 'react-native-video';
import AudioRecorderPlayer from 'react-native-audio-recorder-player';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useGroupChat } from '../utils/useGroupChat';
import type { DirectChatMessage, ConversationMember } from '../utils/useGroupChat';
import type { MediaUploadResult } from '../utils/useDirectChat';
import { API_BASE_URL, getCachedToken } from '../utils/apiClient';
import { getCircleMembers } from '../utils/circleApi';
import { ASSISTANCE_LABEL, type ActivePodAssistance, type PodAssistanceAcceptMeta } from '../utils/podAssistance';
import DAR1_AVATAR from '../assets/dar1_avatar.png';

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:              '#191B21',
    border:          'rgba(255,255,255,0.07)',
    text:            '#FFFFFF',
    textSec:         '#6B7280',
    textDim:         '#374151',
    icon:            'rgba(255,255,255,0.78)',
    inputBg:         'rgba(255,255,255,0.06)',
    inputBorder:     'rgba(255,255,255,0.10)',
    myBubble:        '#3B5BFF',
    myBubbleText:    '#FFFFFF',
    myTimeText:      'rgba(255,255,255,0.55)',
    otherBubble:     'rgba(255,255,255,0.08)',
    otherBubbleText: '#FFFFFF',
    backBtn:         'rgba(255,255,255,0.06)',
    sendActive:      '#3B5BFF',
    sendInactive:    'rgba(255,255,255,0.08)',
} as const;

const LIGHT = {
    bg:              '#f7f7f7',
    border:          'rgba(0,0,0,0.08)',
    text:            '#0F172A',
    textSec:         '#6B7280',
    textDim:         '#C4C8D0',
    icon:            'rgba(0,0,0,0.65)',
    inputBg:         '#ffffff',
    inputBorder:     'rgba(0,0,0,0.10)',
    myBubble:        '#3B5BFF',
    myBubbleText:    '#FFFFFF',
    myTimeText:      'rgba(255,255,255,0.65)',
    otherBubble:     '#ffffff',
    otherBubbleText: '#0F172A',
    backBtn:         'rgba(0,0,0,0.06)',
    sendActive:      '#3B5BFF',
    sendInactive:    'rgba(0,0,0,0.08)',
} as const;

type Palette = Record<keyof typeof DARK, string>;

// ── Types ─────────────────────────────────────────────────
interface UIChatMessage {
    id: string;
    senderName: string;
    initials: string;
    color: string;
    photoUri: string | null;
    text: string;
    time: string;
    isMe: boolean;
    mediaUrl?: string;
    mediaType?: 'image' | 'file' | 'voice' | 'video';
    caption?: string;
    fileName?: string;
    fileMime?: string;
    fileSize?: number;
    durationS?: number;
    assistance?: {
        requestMessageId: string;
        assistanceType: ActivePodAssistance;
        eventTitle: string;
        when: string;
        isOwnRequest: boolean;
        acceptedByName?: string;
    };
}

type PendingMedia = {
    localUri: string;
    type: 'image' | 'file' | 'video';
    fileName: string;
    fileMime: string;
    fileSize?: number;
    upload: Promise<MediaUploadResult>;
};

// A message's bubble only shows a time ("1:00 PM"), which is ambiguous once a
// thread spans more than one day. Date-separator rows are interleaved between
// days so the date is always visible above the first message of that day.
type ChatRow =
    | { rowType: 'message'; key: string; msg: UIChatMessage }
    | { rowType: 'date'; key: string; label: string };

function dayKeyFor(isoString: string): string {
    const d = new Date(isoString);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDateSeparator(isoString: string): string {
    const d = new Date(isoString);
    const now = new Date();
    const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diffDays = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString([], sameYear
        ? { weekday: 'long', month: 'long', day: 'numeric' }
        : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
type Props = NativeStackScreenProps<RootStackParamList, 'GroupChat'>;

// ── Helpers ───────────────────────────────────────────────
const MEMBER_COLORS = ['#4F46E5', '#059669', '#D97706', '#DB2777', '#0EA5E9', '#8B5CF6', '#EF4444', '#F59E0B'];

function colorFromId(id: string): string {
    const hash = id.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
    return MEMBER_COLORS[hash % MEMBER_COLORS.length];
}

// Mirrors the dashboard's profileImageSrc / mobile's profileImageUri — profile_picture
// comes back as raw base64 (no data: prefix) or already as a data:/http(s) URL.
function profileImageUri(raw: string | null | undefined): string | null {
    if (!raw) return null;
    if (raw.startsWith('data:') || raw.startsWith('http')) return raw;
    if (raw.startsWith('/9j/'))   return `data:image/jpeg;base64,${raw}`;
    if (raw.startsWith('iVBOR')) return `data:image/png;base64,${raw}`;
    if (raw.startsWith('R0lGO')) return `data:image/gif;base64,${raw}`;
    return `data:image/jpeg;base64,${raw}`;
}

function initialsFromName(name: string): string {
    const parts = name.trim().split(/\s+/);
    return parts.length >= 2
        ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
        : name.slice(0, 2).toUpperCase();
}

function formatTime(isoString: string): string {
    return new Date(isoString).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatFileSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mimeToLabel(mime: string): string {
    if (mime.includes('pdf')) return 'PDF';
    if (mime.includes('word') || mime.includes('docx')) return 'DOC';
    if (mime.includes('excel') || mime.includes('xlsx')) return 'XLS';
    if (mime.includes('powerpoint') || mime.includes('pptx')) return 'PPT';
    if (mime.includes('zip') || mime.includes('x-zip')) return 'ZIP';
    if (mime.startsWith('text/')) return 'TXT';
    if (mime.startsWith('audio/')) {
        if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
        if (mime.includes('wav')) return 'WAV';
        if (mime.includes('aac')) return 'AAC';
        if (mime.includes('ogg')) return 'OGG';
        return 'AUDIO';
    }
    if (mime.startsWith('video/')) {
        if (mime.includes('mp4')) return 'MP4';
        if (mime.includes('quicktime')) return 'MOV';
        if (mime.includes('webm')) return 'WEBM';
        return 'VIDEO';
    }
    return (mime.split('/')[1] ?? 'FILE').toUpperCase().slice(0, 4);
}

function formatDuration(ms: number): string {
    const s = Math.floor(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function mimeIcon(mime: string): string {
    if (mime.startsWith('audio/')) return 'audiotrack';
    if (mime.startsWith('video/')) return 'videocam';
    if (mime.includes('pdf')) return 'picture-as-pdf';
    return 'insert-drive-file';
}

function toUI(
    m: DirectChatMessage,
    currentUserId: string,
    photoMap: Record<string, string | null>,
    acceptedByRequestId: Map<string, string>,
): UIChatMessage {
    const isImage = m.message_type === 'image';
    const isFile  = m.message_type === 'file';
    const isVoice = m.message_type === 'voice';
    const isVideo = m.message_type === 'video';
    const isAssistanceRequest = m.meta?.type === 'pod_assistance_request';
    const autoContent = m.meta?.file_name as string | undefined;
    const rawUrl = (isImage || isFile || isVoice || isVideo)
        ? (m.meta?.url ?? m.meta?.file_url ?? m.meta?.media_url ?? m.meta?.download_url) as string | undefined
        : undefined;
    const mediaUrl = rawUrl
        ? (rawUrl.startsWith('http')
            ? rawUrl
            : `${API_BASE_URL.replace(/\/api\/v\d+$/, '')}/${rawUrl.replace(/^\/+/, '')}`)
        : undefined;
    return {
        id: m.id,
        // Assistance-request prompts always present as coming from Dar1, even
        // though they're actually posted under the requesting user's own
        // session (no bot account on the backend yet).
        senderName: isAssistanceRequest ? 'Dar1 AI' : m.sender_name,
        initials: initialsFromName(m.sender_name),
        color: colorFromId(m.sender_id),
        photoUri: photoMap[m.sender_id] ?? null,
        text: (isImage || isFile || isVoice || isVideo) ? '' : m.content,
        time: formatTime(m.created_at),
        isMe: isAssistanceRequest ? false : m.sender_id === currentUserId,
        mediaUrl,
        mediaType: isImage ? 'image' : isFile ? 'file' : isVoice ? 'voice' : isVideo ? 'video' : undefined,
        caption:   (isImage || isVideo) && m.content && m.content !== autoContent ? m.content : undefined,
        fileName:  (isImage || isFile || isVideo) ? autoContent : undefined,
        fileMime:  isFile  ? (m.meta?.mime_type as string | undefined) : undefined,
        fileSize:  isFile  ? (m.meta?.size_bytes as number | undefined) : undefined,
        durationS: isVoice ? (m.meta?.duration_s as number | undefined) : undefined,
        assistance: isAssistanceRequest ? {
            requestMessageId: m.id,
            assistanceType: m.meta?.assistance_type as ActivePodAssistance,
            eventTitle: m.meta?.event_title as string,
            when: formatAssistanceWhen(m.meta?.event_date as string, m.meta?.event_time as string),
            isOwnRequest: m.sender_id === currentUserId,
            acceptedByName: acceptedByRequestId.get(m.id),
        } : undefined,
    };
}

function formatAssistanceWhen(dateIso: string, time: string): string {
    if (!dateIso) return '';
    const [h, m] = (time ?? '').split(':').map(Number);
    const d = new Date(dateIso);
    if (!Number.isNaN(h)) d.setHours(h, m || 0, 0, 0);
    const dateLabel = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    const timeLabel = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `${dateLabel} at ${timeLabel}`;
}

// ── Message bubble ─────────────────────────────────────────
function BubbleContent({ msg, textColor, timeColor, onExpandImage, onExpandVideo, onOpenFile, isDownloading, onToggleVoice, voiceState, voiceProgress, onAcceptAssistance, acceptingId }: {
    msg: UIChatMessage;
    textColor: string;
    timeColor: string;
    onExpandImage: (url: string) => void;
    onExpandVideo: (url: string) => void;
    onOpenFile: (msg: UIChatMessage) => void;
    isDownloading: boolean;
    onToggleVoice: (msg: UIChatMessage) => void;
    voiceState: 'idle' | 'playing' | 'paused';
    voiceProgress: { position: number; duration: number };
    onAcceptAssistance: (msg: UIChatMessage) => void;
    acceptingId: string | null;
}) {
    if (msg.assistance) {
        const a = msg.assistance;
        const icon = a.assistanceType === 'need_ride' ? 'directions-car' : 'groups';
        const label = ASSISTANCE_LABEL[a.assistanceType] ?? 'help';
        return (
            <>
                <View style={bubbleStyles.assistanceEyebrow}>
                    <Icon name={icon} size={14} color={textColor} />
                    <Text style={[bubbleStyles.assistanceEyebrowTxt, { color: textColor }]}>Pod Assistance Request</Text>
                </View>
                <Text style={[bubbleStyles.bubbleText, { color: textColor }]}>
                    Needs {label} for "{a.eventTitle}"
                </Text>
                <Text style={[bubbleStyles.assistanceWhen, { color: timeColor }]}>{a.when}</Text>
                {a.acceptedByName ? (
                    <View style={bubbleStyles.assistanceAcceptedRow}>
                        <Icon name="check-circle" size={16} color={textColor} />
                        <Text style={[bubbleStyles.assistanceAcceptedTxt, { color: textColor }]}>
                            Accepted by {a.acceptedByName}
                        </Text>
                    </View>
                ) : a.isOwnRequest ? (
                    <Text style={[bubbleStyles.assistanceWhen, { color: timeColor }]}>Waiting for someone to accept…</Text>
                ) : (
                    <TouchableOpacity
                        style={[bubbleStyles.assistanceAcceptBtn, { borderColor: textColor }]}
                        activeOpacity={0.75}
                        disabled={acceptingId === a.requestMessageId}
                        onPress={() => onAcceptAssistance(msg)}>
                        {acceptingId === a.requestMessageId
                            ? <ActivityIndicator size="small" color={textColor} />
                            : <Text style={[bubbleStyles.assistanceAcceptTxt, { color: textColor }]}>Accept</Text>}
                    </TouchableOpacity>
                )}
                <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
            </>
        );
    }
    if (msg.mediaType === 'image' && msg.mediaUrl) {
        return (
            <>
                <TouchableOpacity activeOpacity={0.85} onPress={() => onExpandImage(msg.mediaUrl!)}>
                    <Image
                        source={{
                            uri: msg.mediaUrl,
                            headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                        }}
                        style={bubbleStyles.mediaImage}
                        resizeMode="cover"
                        onError={e => console.warn('[Chat] Image load error, url:', msg.mediaUrl, e.nativeEvent.error)}
                    />
                </TouchableOpacity>
                {msg.caption ? <Text style={[bubbleStyles.captionText, { color: textColor }]}>{msg.caption}</Text> : null}
                <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
            </>
        );
    }
    if (msg.mediaType === 'video' && msg.mediaUrl) {
        return (
            <>
                <TouchableOpacity activeOpacity={0.85} onPress={() => onExpandVideo(msg.mediaUrl!)}>
                    <Video
                        source={{
                            uri: msg.mediaUrl,
                            headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                        }}
                        style={bubbleStyles.mediaImage}
                        resizeMode="cover"
                        paused
                        muted
                        controls={false}
                        onError={e => console.warn('[Chat] Video load error, url:', msg.mediaUrl, e)}
                    />
                    <View style={bubbleStyles.videoPlayOverlay}>
                        <Icon name="play-arrow" size={32} color="#fff" />
                    </View>
                </TouchableOpacity>
                {msg.caption ? <Text style={[bubbleStyles.captionText, { color: textColor }]}>{msg.caption}</Text> : null}
                <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
            </>
        );
    }
    if (msg.mediaType === 'file') {
        const label = msg.fileMime ? mimeToLabel(msg.fileMime) : 'FILE';
        const size  = msg.fileSize != null ? formatFileSize(msg.fileSize) : '';
        return (
            <>
                <TouchableOpacity
                    style={bubbleStyles.fileCard}
                    activeOpacity={0.7}
                    disabled={isDownloading || !msg.mediaUrl}
                    onPress={() => onOpenFile(msg)}>
                    {isDownloading
                        ? <ActivityIndicator size="small" color={textColor} style={bubbleStyles.fileIcon} />
                        : <Icon name={msg.fileMime ? mimeIcon(msg.fileMime) : 'insert-drive-file'} size={28} color={textColor} style={bubbleStyles.fileIcon} />}
                    <View style={bubbleStyles.fileMeta}>
                        <Text style={[bubbleStyles.fileName, { color: textColor }]} numberOfLines={1}>
                            {msg.fileName ?? 'Attachment'}
                        </Text>
                        <Text style={[bubbleStyles.fileInfo, { color: timeColor }]}>
                            {[label, size].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                </TouchableOpacity>
                <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
            </>
        );
    }
    if (msg.mediaType === 'voice') {
        const isActive = voiceState !== 'idle';
        const durationMs = isActive && voiceProgress.duration > 0
            ? voiceProgress.duration
            : (msg.durationS ?? 0) * 1000;
        const positionMs = isActive ? voiceProgress.position : 0;
        const progress = durationMs > 0 ? Math.min(positionMs / durationMs, 1) : 0;
        return (
            <>
                <TouchableOpacity
                    style={bubbleStyles.voiceRow}
                    activeOpacity={0.7}
                    disabled={!msg.mediaUrl}
                    onPress={() => onToggleVoice(msg)}>
                    <Icon name={voiceState === 'playing' ? 'pause' : 'play-arrow'} size={26} color={textColor} />
                    <View style={[bubbleStyles.voiceTrack, { backgroundColor: timeColor }]}>
                        <View style={[bubbleStyles.voiceTrackFill, { width: `${progress * 100}%`, backgroundColor: textColor }]} />
                    </View>
                    <Text style={[bubbleStyles.voiceDuration, { color: timeColor }]}>
                        {formatDuration(durationMs)}
                    </Text>
                </TouchableOpacity>
                <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
            </>
        );
    }
    return (
        <>
            <Text style={[bubbleStyles.bubbleText, { color: textColor }]}>{msg.text}</Text>
            <Text style={[bubbleStyles.timeText, { color: timeColor }]}>{msg.time}</Text>
        </>
    );
}

const DAR1_NAMES = new Set(['Dar1 AI', 'Dar1.AI', 'Dar1', 'dar1', 'dar1 ai']);

// Stable reference so rows that aren't the active voice note don't get a new
// `voiceProgress` prop on every playback tick, letting React.memo bail out.
const IDLE_VOICE_PROGRESS = { position: 0, duration: 0 };

const MessageBubble = React.memo(function MessageBubble({ msg, T, onExpandImage, onExpandVideo, onOpenFile, isDownloading, onToggleVoice, voiceState, voiceProgress, onAcceptAssistance, acceptingId }: {
    msg: UIChatMessage;
    T: Palette;
    onExpandImage: (url: string) => void;
    onExpandVideo: (url: string) => void;
    onOpenFile: (msg: UIChatMessage) => void;
    isDownloading: boolean;
    onToggleVoice: (msg: UIChatMessage) => void;
    voiceState: 'idle' | 'playing' | 'paused';
    voiceProgress: { position: number; duration: number };
    onAcceptAssistance: (msg: UIChatMessage) => void;
    acceptingId: string | null;
}) {
    const isDar1 = DAR1_NAMES.has(msg.senderName);

    if (msg.isMe) {
        return (
            <View style={bubbleStyles.myRow}>
                <View style={[bubbleStyles.myBubble, { backgroundColor: T.myBubble }, (msg.mediaType === 'image' || msg.mediaType === 'video') && bubbleStyles.mediaBubble]}>
                    <BubbleContent msg={msg} textColor={T.myBubbleText} timeColor={T.myTimeText} onExpandImage={onExpandImage} onExpandVideo={onExpandVideo} onOpenFile={onOpenFile} isDownloading={isDownloading} onToggleVoice={onToggleVoice} voiceState={voiceState} voiceProgress={voiceProgress} onAcceptAssistance={onAcceptAssistance} acceptingId={acceptingId} />
                </View>
            </View>
        );
    }

    return (
        <View style={bubbleStyles.otherRow}>
            {isDar1 ? (
                <Image source={DAR1_AVATAR} style={bubbleStyles.avatar} resizeMode="cover" />
            ) : msg.photoUri ? (
                <Image source={{ uri: msg.photoUri }} style={bubbleStyles.avatar} resizeMode="cover" />
            ) : (
                <View style={[bubbleStyles.avatar, { backgroundColor: msg.color }]}>
                    <Text style={bubbleStyles.avatarTxt}>{msg.initials}</Text>
                </View>
            )}
            <View style={bubbleStyles.otherContent}>
                <Text style={[bubbleStyles.senderName, { color: T.textSec }]}>{msg.senderName}</Text>
                <View style={[bubbleStyles.otherBubble, { backgroundColor: T.otherBubble, borderColor: T.border }, (msg.mediaType === 'image' || msg.mediaType === 'video') && bubbleStyles.mediaBubble]}>
                    <BubbleContent msg={msg} textColor={T.otherBubbleText} timeColor={T.textSec} onExpandImage={onExpandImage} onExpandVideo={onExpandVideo} onOpenFile={onOpenFile} isDownloading={isDownloading} onToggleVoice={onToggleVoice} voiceState={voiceState} voiceProgress={voiceProgress} onAcceptAssistance={onAcceptAssistance} acceptingId={acceptingId} />
                </View>
            </View>
        </View>
    );
});

// ── Date separator ──────────────────────────────────────────
function DateSeparator({ label, T }: { label: string; T: Palette }) {
    return (
        <View style={bubbleStyles.dateSeparatorRow}>
            <View style={[bubbleStyles.dateSeparatorPill, { backgroundColor: T.inputBg }]}>
                <Text style={[bubbleStyles.dateSeparatorTxt, { color: T.textSec }]}>{label}</Text>
            </View>
        </View>
    );
}

// ── Member cluster ─────────────────────────────────────────
function MemberCluster({ members, photoMap, T }: { members: ConversationMember[]; photoMap: Record<string, string | null>; T: Palette }) {
    const visible = members.slice(0, 5);
    return (
        <View style={styles.cluster}>
            {visible.map((m, i) => {
                const photoUri = photoMap[m.user_id];
                return (
                    <View
                        key={m.user_id}
                        style={[
                            styles.clusterAvatar,
                            {
                                backgroundColor: colorFromId(m.user_id),
                                marginLeft: i === 0 ? 0 : -9,
                                zIndex: visible.length - i,
                                borderColor: T.bg,
                            },
                        ]}>
                        {photoUri
                            ? <Image source={{ uri: photoUri }} style={styles.clusterPhoto} />
                            : <Text style={styles.clusterTxt}>{initialsFromName(m.name)}</Text>}
                    </View>
                );
            })}
        </View>
    );
}

// ── Screen ─────────────────────────────────────────────────
export default function GroupChatScreen({ navigation, route }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const T = mode === 'light' ? LIGHT : DARK;
    const { authState, activeMembership } = useAuth();

    const currentUserId = authState.responderProfile?.id ?? '';
    const { messages: apiMessages, members, isLoading, sendMessage: hookSend, uploadMedia, sendImageMessage, sendFileMessage, sendVoiceMessage, sendVideoMessage, loadMore, hasMore } = useGroupChat();

    const [photoMap, setPhotoMap] = useState<Record<string, string | null>>({});
    useEffect(() => {
        const orgId = activeMembership?.org_id;
        if (!orgId) return;
        getCircleMembers(orgId)
            .then(circleMembers => setPhotoMap(
                Object.fromEntries(circleMembers.map(m => [m.user_id, profileImageUri(m.profile_picture)])),
            ))
            .catch((e) => console.warn('[GroupChat] getCircleMembers failed:', e));
    }, [activeMembership?.org_id]);

    // requestMessageId → acceptor's display name, derived from any later
    // pod_assistance_accept message referencing it.
    const acceptedByRequestId = useMemo(() => {
        const map = new Map<string, string>();
        for (const m of apiMessages) {
            const reqId = m.meta?.type === 'pod_assistance_accept' ? m.meta?.request_message_id as string | undefined : undefined;
            if (reqId && !map.has(reqId)) map.set(reqId, m.sender_name);
        }
        return map;
    }, [apiMessages]);

    // Messages interleaved with date-separator rows, reversed (newest-first)
    // to feed the inverted FlatList below. Memoized so typing in the composer
    // (or any other local state change) doesn't produce a new array identity
    // every render — an unmemoized map() here made the whole message list
    // re-render on every keystroke.
    const chatRows = useMemo<ChatRow[]>(() => {
        const rows: ChatRow[] = [];
        let lastDayKey: string | null = null;
        for (const raw of apiMessages) {
            const dayKey = dayKeyFor(raw.created_at);
            if (dayKey !== lastDayKey) {
                rows.push({ rowType: 'date', key: `date-${dayKey}`, label: formatDateSeparator(raw.created_at) });
                lastDayKey = dayKey;
            }
            rows.push({ rowType: 'message', key: raw.id, msg: toUI(raw, currentUserId, photoMap, acceptedByRequestId) });
        }
        rows.reverse();
        return rows;
    }, [apiMessages, currentUserId, photoMap, acceptedByRequestId]);

    const uiMessages = useMemo(
        () => chatRows.filter((r): r is Extract<ChatRow, { rowType: 'message' }> => r.rowType === 'message').map(r => r.msg),
        [chatRows],
    );

    const [acceptingId, setAcceptingId] = useState<string | null>(null);
    const handleAcceptAssistance = useCallback(async (msg: UIChatMessage) => {
        if (!msg.assistance || acceptingId) return;
        const { requestMessageId, assistanceType, eventTitle } = msg.assistance;
        setAcceptingId(requestMessageId);
        const acceptorName = authState.responderProfile?.name ?? 'A family member';
        const content = `${acceptorName} will help with ${ASSISTANCE_LABEL[assistanceType]} for "${eventTitle}".`;
        const metadata: PodAssistanceAcceptMeta = {
            type: 'pod_assistance_accept',
            request_message_id: requestMessageId,
            assistance_type: assistanceType,
        };
        try {
            await hookSend(content, metadata);
        } catch (e) {
            console.warn('[GroupChat] Failed to accept assistance request:', e);
            Alert.alert('Error', 'Could not send your response. Please try again.');
        } finally {
            setAcceptingId(null);
        }
    }, [acceptingId, authState.responderProfile?.name, hookSend]);

    const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set());
    const [previewPdf, setPreviewPdf] = useState<{ uri: string; name: string } | null>(null);
    const handleOpenFile = useCallback(async (msg: UIChatMessage) => {
        if (!msg.mediaUrl || downloadingIds.has(msg.id)) return;
        setDownloadingIds(prev => new Set(prev).add(msg.id));
        try {
            const isPdf = msg.fileMime === 'application/pdf' || (msg.fileName?.toLowerCase().endsWith('.pdf') ?? false);
            const localPath = `${RNFS.CachesDirectoryPath}/${msg.id}-${msg.fileName ?? 'attachment'}`;
            if (!(await RNFS.exists(localPath))) {
                const { promise } = RNFS.downloadFile({
                    fromUrl: msg.mediaUrl,
                    toFile: localPath,
                    headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                });
                const result = await promise;
                if (result.statusCode && result.statusCode >= 400) {
                    await RNFS.unlink(localPath).catch(() => {});
                    throw new Error(`Download failed (${result.statusCode})`);
                }
            }
            if (isPdf) {
                setPreviewPdf({ uri: localPath, name: msg.fileName ?? 'Document.pdf' });
            } else {
                await Share.share({ url: `file://${localPath}` });
            }
        } catch (e) {
            console.warn('[GroupChat] handleOpenFile failed:', e);
            Alert.alert('Error', 'Could not open this file.');
        } finally {
            setDownloadingIds(prev => {
                const next = new Set(prev);
                next.delete(msg.id);
                return next;
            });
        }
    }, [downloadingIds]);

    const [inputText, setInputText] = useState('');
    const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);
    const [expandedImageUrl, setExpandedImageUrl] = useState<string | null>(null);
    const [expandedVideoUrl, setExpandedVideoUrl] = useState<string | null>(null);
    const { width: screenW, height: screenH } = useWindowDimensions();
    const listRef = useRef<FlatList>(null);
    const pendingSentRef = useRef(false);

    // The list is inverted (see FlatList below), so uiMessages[0] is the newest
    // message and offset 0 *is* the bottom of the screen — no need to measure
    // content height the way scrollToEnd() does, which raced with virtualized
    // rows that hadn't laid out yet and was why the screen sometimes opened
    // scrolled short of the latest message. Keyed off the newest message's id
    // (not length) so loading older messages via loadMore, which appends to
    // the end of this reversed array, never yanks the view back down.
    const hasScrolledOnceRef = useRef(false);
    const lastMessageId = uiMessages[0]?.id;
    useEffect(() => {
        if (!lastMessageId) return;
        const animated = hasScrolledOnceRef.current;
        hasScrolledOnceRef.current = true;
        requestAnimationFrame(() => listRef.current?.scrollToOffset({ offset: 0, animated }));
    }, [lastMessageId]);

    // ── Voice note state ──────────────────────────────────
    const [showVoiceModal, setShowVoiceModal] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const [recordedPath, setRecordedPath] = useState<string | null>(null);
    // AudioRecorderPlayer exports an instance, not a class
    const recorderRef = useRef(AudioRecorderPlayer);
    const pulseAnim = useRef(new Animated.Value(1)).current;
    const pulseLoopRef = useRef<Animated.CompositeAnimation | null>(null);

    const pendingMessage = route?.params?.pendingMessage;
    useEffect(() => {
        if (!pendingMessage?.trim() || pendingSentRef.current) return;
        pendingSentRef.current = true;
        hookSend(pendingMessage).catch((e) => console.warn('[GroupChat] Failed to send pending message:', e));
    // only fire once on mount when a pendingMessage is present
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const startRecording = useCallback(async () => {
        try {
            if (Platform.OS === 'android') {
                const granted = await PermissionsAndroid.request(
                    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
                    {
                        title: 'Microphone Permission',
                        message: 'Mantle needs microphone access to record voice notes.',
                        buttonPositive: 'Allow',
                    },
                );
                if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
                    Alert.alert('Error', 'Microphone permission is required to record voice notes.');
                    return;
                }
            }
            const path = await recorderRef.current.startRecorder();
            recorderRef.current.addRecordBackListener((e: { currentPosition: number }) => setRecordingDuration(e.currentPosition));
            setRecordedPath(path);
            setIsRecording(true);
            pulseLoopRef.current = Animated.loop(
                Animated.sequence([
                    Animated.timing(pulseAnim, { toValue: 1.12, duration: 600, useNativeDriver: true }),
                    Animated.timing(pulseAnim, { toValue: 1.00, duration: 600, useNativeDriver: true }),
                ])
            );
            pulseLoopRef.current.start();
        } catch {
            Alert.alert('Error', 'Could not start recording. Please check microphone permissions.');
        }
    }, [pulseAnim]);

    const stopRecording = useCallback(async () => {
        pulseLoopRef.current?.stop();
        pulseAnim.setValue(1);
        try {
            const path = await recorderRef.current.stopRecorder();
            recorderRef.current.removeRecordBackListener();
            setRecordedPath(path);
        } catch { /* keep recordedPath from startRecorder */ }
        setIsRecording(false);
    }, [pulseAnim]);

    const discardVoiceNote = useCallback(async () => {
        if (isRecording) await stopRecording();
        setShowVoiceModal(false);
        setRecordedPath(null);
        setRecordingDuration(0);
    }, [isRecording, stopRecording]);

    const sendVoiceNote = useCallback(async () => {
        if (!recordedPath) return;
        const path = recordedPath;
        const durationS = Math.round(recordingDuration / 1000);
        setShowVoiceModal(false);
        setRecordedPath(null);
        setRecordingDuration(0);
        try {
            const filename = `voice-${Date.now()}.m4a`;
            const media = await uploadMedia(path, filename, 'audio/m4a');
            await sendVoiceMessage(media, durationS);
            setTimeout(() => listRef.current?.scrollToOffset({ offset: 0, animated: true }), 60);
        } catch (e) {
            console.warn('[GroupChat] sendVoiceNote failed:', e);
            Alert.alert('Error', 'Failed to send voice note. Please try again.');
        }
    }, [recordedPath, recordingDuration, uploadMedia, sendVoiceMessage]);

    // ── Voice message playback ─────────────────────────────
    const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
    const [isVoicePaused, setIsVoicePaused] = useState(false);
    const [voiceProgress, setVoiceProgress] = useState<{ position: number; duration: number }>({ position: 0, duration: 0 });

    // Stop any in-flight recording/playback when the screen unmounts (e.g. the
    // user backs out mid-recording or mid-playback) so audio doesn't keep
    // running, and listeners don't fire setState against an unmounted screen.
    useEffect(() => {
        return () => {
            recorderRef.current.stopPlayer().catch(() => {});
            recorderRef.current.stopRecorder().catch(() => {});
        };
    }, []);

    useEffect(() => {
        recorderRef.current.addPlaybackEndListener(() => {
            recorderRef.current.removePlayBackListener();
            setPlayingVoiceId(null);
            setIsVoicePaused(false);
            setVoiceProgress({ position: 0, duration: 0 });
        });
        return () => recorderRef.current.removePlaybackEndListener();
    }, []);

    const handleToggleVoice = useCallback(async (msg: UIChatMessage) => {
        if (!msg.mediaUrl) return;
        try {
            if (playingVoiceId === msg.id) {
                if (isVoicePaused) {
                    await recorderRef.current.resumePlayer();
                    setIsVoicePaused(false);
                } else {
                    await recorderRef.current.pausePlayer();
                    setIsVoicePaused(true);
                }
                return;
            }
            if (playingVoiceId) {
                await recorderRef.current.stopPlayer();
                recorderRef.current.removePlayBackListener();
            }
            setVoiceProgress({ position: 0, duration: (msg.durationS ?? 0) * 1000 });

            // react-native-audio-recorder-player ignores httpHeaders on iOS remote playback,
            // so an authenticated media URL fails with a generic "couldn't be opened" error.
            // Download it locally (with auth) first, then play the local file.
            const localPath = `${RNFS.CachesDirectoryPath}/voice-${msg.id}.m4a`;
            if (!(await RNFS.exists(localPath))) {
                const { promise } = RNFS.downloadFile({
                    fromUrl: msg.mediaUrl,
                    toFile: localPath,
                    headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                });
                const result = await promise;
                if (result.statusCode && result.statusCode >= 400) {
                    await RNFS.unlink(localPath).catch(() => {});
                    throw new Error(`Voice note download failed (${result.statusCode})`);
                }
            }

            await recorderRef.current.startPlayer(localPath);
            recorderRef.current.addPlayBackListener((e) => setVoiceProgress({ position: e.currentPosition, duration: e.duration }));
            setPlayingVoiceId(msg.id);
            setIsVoicePaused(false);
        } catch (e) {
            console.warn('[GroupChat] voice playback failed:', msg.mediaUrl, e);
            Alert.alert('Error', 'Could not play this voice note.');
        }
    }, [playingVoiceId, isVoicePaused]);

    const handleAttach = useCallback(() => {
        Alert.alert('Attach', 'Choose a source', [
            {
                text: 'Camera',
                onPress: async () => {
                    const result = await launchCamera({ mediaType: 'mixed', quality: 0.8 });
                    if (!result.didCancel && result.assets?.[0]?.uri) {
                        const asset = result.assets[0];
                        const mime = asset.type ?? 'image/jpeg';
                        const isVideo = mime.startsWith('video/');
                        const filename = asset.fileName ?? `${isVideo ? 'video' : 'photo'}-${Date.now()}.${isVideo ? 'mp4' : 'jpg'}`;
                        setPendingMedia({ localUri: asset.uri!, type: isVideo ? 'video' : 'image', fileName: filename, fileMime: mime, fileSize: asset.fileSize, upload: uploadMedia(asset.uri!, filename, mime) });
                    }
                },
            },
            {
                text: 'Photo Library',
                onPress: async () => {
                    const result = await launchImageLibrary({ mediaType: 'mixed', quality: 0.8 });
                    if (!result.didCancel && result.assets?.[0]?.uri) {
                        const asset = result.assets[0];
                        const filename = asset.fileName ?? `media-${Date.now()}`;
                        const mime = asset.type ?? 'image/jpeg';
                        const isVideo = mime.startsWith('video/');
                        setPendingMedia({ localUri: asset.uri!, type: isVideo ? 'video' : 'image', fileName: filename, fileMime: mime, fileSize: asset.fileSize, upload: uploadMedia(asset.uri!, filename, mime) });
                    }
                },
            },
            {
                text: 'Choose File',
                onPress: async () => {
                    try {
                        const [file] = await DocumentPicker.pick({ type: [DocumentPicker.types.allFiles] });
                        const filename = file.name ?? `file-${Date.now()}`;
                        const mime = file.type ?? 'application/octet-stream';
                        const isVideo = mime.startsWith('video/');
                        setPendingMedia({ localUri: file.uri, type: isVideo ? 'video' : 'file', fileName: filename, fileMime: mime, fileSize: file.size ?? undefined, upload: uploadMedia(file.uri, filename, mime) });
                    } catch (e) {
                        if (!DocumentPicker.isCancel(e)) Alert.alert('Error', 'Could not open file.');
                    }
                },
            },
            { text: 'Cancel', style: 'cancel' },
        ]);
    }, [uploadMedia]);

    const handleSend = useCallback(async () => {
        const caption = inputText.trim();
        if (!pendingMedia && !caption) return;
        setInputText('');
        const captured = pendingMedia;
        setPendingMedia(null);
        try {
            if (captured) {
                const media = await captured.upload;
                if (captured.type === 'image') {
                    await sendImageMessage(media, caption);
                } else if (captured.type === 'video') {
                    await sendVideoMessage(media, caption);
                } else {
                    await sendFileMessage(media);
                    if (caption) await hookSend(caption);
                }
            } else {
                await hookSend(caption);
            }
        } catch (e) {
            console.warn('[GroupChat] handleSend failed:', e);
            Alert.alert('Error', 'Failed to send. Please try again.');
        }
    }, [inputText, pendingMedia, sendImageMessage, sendFileMessage, sendVideoMessage, hookSend]);

    const canSend = inputText.trim().length > 0 || pendingMedia !== null;

    return (
        <SafeAreaView style={[styles.root, { backgroundColor: T.bg }]} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header ─────────────────────────────────── */}
            <View style={styles.header}>
                <TouchableOpacity
                    onPress={() => navigation.goBack()}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                    style={[styles.backBtn, { backgroundColor: T.backBtn }]}>
                    <Icon name="arrow-back" size={20} color={T.icon} />
                </TouchableOpacity>

                <View style={styles.headerMid}>
                    <Text style={[styles.headerTitle, { color: T.text }]}>My People</Text>
                    <Text style={[styles.headerSub, { color: T.textSec }]}>
                        {members.length > 0 ? ` ${members.length} members` : ''}
                    </Text>
                </View>

                {members.length > 0
                    ? <MemberCluster members={members} photoMap={photoMap} T={T} />
                    : isLoading && <ActivityIndicator size="small" color={T.textSec} />
                }
            </View>

            {/* ── Messages + input ───────────────────────── */}
            <KeyboardAvoidingView
                style={styles.flex}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}>

                {isLoading && uiMessages.length === 0 && (
                    <ActivityIndicator size="small" color={T.textSec} style={styles.loader} />
                )}

                <FlatList
                    ref={listRef}
                    inverted
                    data={chatRows}
                    keyExtractor={row => row.key}
                    renderItem={({ item: row }) => row.rowType === 'date' ? (
                        <DateSeparator label={row.label} T={T} />
                    ) : (
                        <MessageBubble
                            msg={row.msg}
                            T={T}
                            onExpandImage={setExpandedImageUrl}
                            onExpandVideo={setExpandedVideoUrl}
                            onOpenFile={handleOpenFile}
                            isDownloading={downloadingIds.has(row.msg.id)}
                            onToggleVoice={handleToggleVoice}
                            voiceState={playingVoiceId !== row.msg.id ? 'idle' : isVoicePaused ? 'paused' : 'playing'}
                            voiceProgress={playingVoiceId === row.msg.id ? voiceProgress : IDLE_VOICE_PROGRESS}
                            onAcceptAssistance={handleAcceptAssistance}
                            acceptingId={acceptingId}
                        />
                    )}
                    contentContainerStyle={styles.list}
                    showsVerticalScrollIndicator={false}
                    onEndReached={hasMore ? loadMore : undefined}
                    onEndReachedThreshold={0.3}
                    scrollToOverflowEnabled
                />

                {/* ── Preview strip ──────────────────────── */}
                {pendingMedia && (
                    <View style={[styles.previewBar, { backgroundColor: T.inputBg, borderTopColor: T.border }]}>
                        {pendingMedia.type === 'image' ? (
                            <Image source={{ uri: pendingMedia.localUri }} style={styles.previewThumb} resizeMode="cover" />
                        ) : pendingMedia.type === 'video' ? (
                            <View style={styles.previewThumb}>
                                <Video source={{ uri: pendingMedia.localUri }} style={styles.previewThumb} resizeMode="cover" paused muted controls={false} />
                                <View style={bubbleStyles.videoPlayOverlay}>
                                    <Icon name="play-arrow" size={20} color="#fff" />
                                </View>
                            </View>
                        ) : (
                            <View style={styles.previewFile}>
                                <Icon name={mimeIcon(pendingMedia.fileMime)} size={22} color={T.icon} />
                                <Text style={[styles.previewFileName, { color: T.text }]} numberOfLines={1}>
                                    {pendingMedia.fileName}
                                </Text>
                            </View>
                        )}
                        <TouchableOpacity onPress={() => setPendingMedia(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Icon name="close" size={18} color={T.textSec} />
                        </TouchableOpacity>
                    </View>
                )}

                {/* ── Input bar ──────────────────────────── */}
                <View
                    style={[
                        styles.inputBar,
                        {
                            backgroundColor: T.bg,
                            borderTopColor: T.border,
                            paddingBottom: insets.bottom + 8,
                        },
                    ]}>
                    <TouchableOpacity
                        onPress={handleAttach}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={[styles.attachBtn, { backgroundColor: T.inputBg, borderColor: T.inputBorder }]}
                        activeOpacity={0.7}>
                        <Icon name="attach-file" size={20} color={T.icon} />
                    </TouchableOpacity>
                    <TouchableOpacity
                        onPress={async () => {
                            setRecordedPath(null);
                            setRecordingDuration(0);
                            setIsRecording(false);
                            setShowVoiceModal(true);
                            // Small delay so the modal is visible before recording starts
                            setTimeout(startRecording, 150);
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={[styles.attachBtn, { backgroundColor: T.inputBg, borderColor: T.inputBorder }]}
                        activeOpacity={0.7}>
                        <Icon name="mic" size={20} color={T.icon} />
                    </TouchableOpacity>
                    <View style={[styles.inputWrap, { backgroundColor: T.inputBg, borderColor: T.inputBorder }]}>
                        <TextInput
                            style={[styles.input, { color: T.text }]}
                            placeholder={pendingMedia ? 'Add a caption...' : 'Message your people...'}
                            placeholderTextColor={T.textSec}
                            value={inputText}
                            onChangeText={setInputText}
                            multiline
                            onSubmitEditing={handleSend}
                            submitBehavior="submit"
                        />
                    </View>
                    <TouchableOpacity
                        style={[styles.sendBtn, { backgroundColor: canSend ? T.sendActive : T.sendInactive }]}
                        onPress={handleSend}
                        disabled={!canSend}
                        activeOpacity={0.8}>
                        <Icon name="send" size={18} color={canSend ? '#FFFFFF' : T.textSec} />
                    </TouchableOpacity>
                </View>

            </KeyboardAvoidingView>

            {/* ── Voice note modal ───────────────────────── */}
            <Modal
                visible={showVoiceModal}
                transparent
                animationType="slide"
                onRequestClose={discardVoiceNote}>
                <TouchableOpacity
                    style={styles.voiceBackdrop}
                    activeOpacity={1}
                    onPress={isRecording ? undefined : discardVoiceNote}
                />
                <View style={[styles.voiceSheet, { backgroundColor: "#ffffff" }]}>
                    <View style={[styles.voiceHandle, { backgroundColor: T.border }]} />

                    <Text style={[styles.voiceTitle, { color: T.text }]}>Voice Note</Text>

                    {/* Timer */}
                    <Text style={[styles.voiceTimer, { color: isRecording ? '#EF4444' : T.textSec }]}>
                        {formatDuration(recordingDuration)}
                    </Text>

                    {/* Mic button */}
                    <Animated.View style={{ transform: [{ scale: pulseAnim }] }}>
                        <TouchableOpacity
                            activeOpacity={0.8}
                            style={[
                                styles.voiceMicBtn,
                                { backgroundColor: isRecording ? '#EF4444' : recordedPath ? '#22C55E' : T.sendActive },
                            ]}
                            onPress={isRecording ? stopRecording : (recordedPath ? undefined : startRecording)}>
                            <Icon
                                name={isRecording ? 'stop' : recordedPath ? 'check' : 'mic'}
                                size={36}
                                color="#fff"
                            />
                        </TouchableOpacity>
                    </Animated.View>

                    <Text style={[styles.voiceHint, { color: T.textSec }]}>
                        {isRecording ? 'Tap to stop' : recordedPath ? 'Ready to send' : 'Tap to record'}
                    </Text>

                    {/* Actions (shown after recording stops) */}
                    {recordedPath && !isRecording && (
                        <View style={styles.voiceActions}>
                            <TouchableOpacity
                                style={[styles.voiceActionBtn, { backgroundColor: T.sendInactive }]}
                                activeOpacity={0.75}
                                onPress={discardVoiceNote}>
                                <Icon name="delete" size={20} color={T.textSec} />
                                <Text style={[styles.voiceActionTxt, { color: T.textSec }]}>Discard</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.voiceActionBtn, { backgroundColor: T.sendActive }]}
                                activeOpacity={0.75}
                                onPress={sendVoiceNote}>
                                <Icon name="send" size={20} color="#fff" />
                                <Text style={[styles.voiceActionTxt, { color: '#fff' }]}>Send</Text>
                            </TouchableOpacity>
                        </View>
                    )}

                    <View style={{ height: insets.bottom + 8 }} />
                </View>
            </Modal>

            {/* ── Full-screen image viewer ────────────────── */}
            <Modal
                visible={!!expandedImageUrl}
                transparent
                animationType="fade"
                statusBarTranslucent
                onRequestClose={() => setExpandedImageUrl(null)}>
                <View style={styles.imageModal}>
                    <ScrollView
                        style={{ flex: 1 }}
                        contentContainerStyle={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}
                        maximumZoomScale={4}
                        minimumZoomScale={1}
                        bouncesZoom
                        centerContent
                        showsVerticalScrollIndicator={false}
                        showsHorizontalScrollIndicator={false}>
                        <Image
                            source={{
                                uri: expandedImageUrl ?? undefined,
                                headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                            }}
                            style={{ width: screenW, height: screenH }}
                            resizeMode="contain"
                        />
                    </ScrollView>
                    <TouchableOpacity
                        style={[styles.imageModalClose, { top: insets.top + 12 }]}
                        onPress={() => setExpandedImageUrl(null)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Icon name="close" size={22} color="#fff" />
                    </TouchableOpacity>
                </View>
            </Modal>

            {/* ── Full-screen video viewer ────────────────── */}
            <Modal
                visible={!!expandedVideoUrl}
                transparent
                animationType="fade"
                statusBarTranslucent
                onRequestClose={() => setExpandedVideoUrl(null)}>
                <View style={styles.imageModal}>
                    {expandedVideoUrl && (
                        <Video
                            source={{
                                uri: expandedVideoUrl,
                                headers: { Authorization: `Bearer ${getCachedToken() ?? ''}` },
                            }}
                            style={{ width: screenW, height: screenH }}
                            resizeMode="contain"
                            controls
                            paused={false}
                            onError={e => console.warn('[Chat] Video playback error, url:', expandedVideoUrl, e)}
                        />
                    )}
                    <TouchableOpacity
                        style={[styles.imageModalClose, { top: insets.top + 12 }]}
                        onPress={() => setExpandedVideoUrl(null)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                        <Icon name="close" size={22} color="#fff" />
                    </TouchableOpacity>
                </View>
            </Modal>

            {/* ── PDF preview ────────────────────────────── */}
            <Modal
                visible={!!previewPdf}
                animationType="slide"
                statusBarTranslucent
                onRequestClose={() => setPreviewPdf(null)}>
                <SafeAreaView style={[styles.pdfModal, { backgroundColor: T.bg }]} edges={['bottom']}>
                    <View style={[styles.pdfHeader, { borderBottomColor: T.border, paddingTop: insets.top + 12 }]}>
                        <TouchableOpacity
                            onPress={() => setPreviewPdf(null)}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Icon name="close" size={24} color={T.text} />
                        </TouchableOpacity>
                        <Text style={[styles.pdfHeaderTitle, { color: T.text }]} numberOfLines={1}>
                            {previewPdf?.name}
                        </Text>
                        <TouchableOpacity
                            onPress={() => previewPdf && Share.share({ url: `file://${previewPdf.uri}` })}
                            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Icon name="ios-share" size={22} color={T.text} />
                        </TouchableOpacity>
                    </View>
                    {previewPdf && (
                        <Pdf
                            source={{ uri: `file://${previewPdf.uri}` }}
                            style={styles.pdfView}
                            onError={(e) => {
                                console.warn('[GroupChat] PDF preview failed to load:', e);
                                Alert.alert('Error', 'Could not open this PDF.');
                                setPreviewPdf(null);
                            }}
                        />
                    )}
                </SafeAreaView>
            </Modal>
        </SafeAreaView>
    );
}

// ── Styles ─────────────────────────────────────────────────
const styles = StyleSheet.create({
    root:  { flex: 1 },
    flex:  { flex: 1 },
    loader: { marginVertical: 8 },

    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 14,
        gap: 12,
    },
    backBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerMid:    { flex: 1 },
    headerTitle:  { fontSize: 19, fontWeight: '700' },
    headerSub:    { fontSize: 12, marginTop: 2 },

    cluster: { flexDirection: 'row', alignItems: 'center' },
    clusterAvatar: {
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
    },
    clusterTxt: { color: '#FFF', fontSize: 10, fontWeight: '700' },
    clusterPhoto: { width: 30, height: 30, borderRadius: 15 },

    // Content is inverted, so paddingTop here renders at the visual bottom
    // (next to the input bar) and paddingBottom renders at the visual top
    // (next to the header) — swapped from a non-inverted list to keep the
    // same on-screen spacing.
    list: {
        paddingHorizontal: 16,
        paddingTop: 8,
        paddingBottom: 12,
        gap: 14,
    },

    inputBar: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        paddingHorizontal: 16,
        paddingTop: 10,
        gap: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    attachBtn: {
        width: 42,
        height: 42,
        borderRadius: 21,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: StyleSheet.hairlineWidth,
    },
    inputWrap: {
        flex: 1,
        borderRadius: 22,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 16,
        paddingVertical: 10,
        maxHeight: 120,
    },
    input: { fontSize: 15, lineHeight: 20, padding: 0 },
    sendBtn: {
        width: 42,
        height: 42,
        borderRadius: 21,
        alignItems: 'center',
        justifyContent: 'center',
    },

    voiceBackdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    voiceSheet: {
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingTop: 10,
        paddingHorizontal: 24,
        alignItems: 'center',
    },
    voiceHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        marginBottom: 18,
    },
    voiceTitle: {
        fontSize: 17,
        fontWeight: '700',
        marginBottom: 16,
    },
    voiceTimer: {
        fontSize: 42,
        fontWeight: '200',
        letterSpacing: 2,
        marginBottom: 28,
        fontVariant: ['tabular-nums'],
    },
    voiceMicBtn: {
        width: 88,
        height: 88,
        borderRadius: 44,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 14,
    },
    voiceHint: {
        fontSize: 13,
        marginBottom: 28,
    },
    voiceActions: {
        flexDirection: 'row',
        gap: 14,
        marginBottom: 8,
        alignSelf: 'stretch',
    },
    voiceActionBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 14,
        borderRadius: 16,
    },
    voiceActionTxt: {
        fontSize: 15,
        fontWeight: '700',
    },

    previewBar: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        paddingVertical: 8,
        gap: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    previewThumb: {
        width: 52,
        height: 52,
        borderRadius: 8,
    },
    previewFile: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    previewFileName: {
        flex: 1,
        fontSize: 13,
    },

    imageModal: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.95)',
    },
    imageModalClose: {
        position: 'absolute',
        right: 16,
        width: 38,
        height: 38,
        borderRadius: 19,
        backgroundColor: 'rgba(255,255,255,0.15)',
        alignItems: 'center',
        justifyContent: 'center',
    },

    pdfModal: { flex: 1 },
    pdfHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 12,
        borderBottomWidth: StyleSheet.hairlineWidth,
    },
    pdfHeaderTitle: { flex: 1, fontSize: 15, fontWeight: '600', textAlign: 'center' },
    pdfView: { flex: 1, width: '100%' },
});

const bubbleStyles = StyleSheet.create({
    dateSeparatorRow: {
        alignItems: 'center',
        marginVertical: 6,
    },
    dateSeparatorPill: {
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 5,
    },
    dateSeparatorTxt: {
        fontSize: 12,
        fontWeight: '600',
    },

    myRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
    },
    myBubble: {
        maxWidth: '75%',
        borderRadius: 18,
        borderBottomRightRadius: 4,
        paddingHorizontal: 14,
        paddingVertical: 10,
        gap: 4,
    },

    otherRow: {
        flexDirection: 'row',
        alignItems: 'flex-end',
        gap: 8,
    },
    avatar: {
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarTxt:    { color: '#FFF', fontSize: 13, fontWeight: '700' },
    otherContent: { gap: 3, flex: 1 },
    senderName:   { fontSize: 12, fontWeight: '600', marginLeft: 2 },
    otherBubble: {
        alignSelf: 'flex-start',
        maxWidth: '85%',
        borderRadius: 18,
        borderBottomLeftRadius: 4,
        borderWidth: StyleSheet.hairlineWidth,
        paddingHorizontal: 14,
        paddingVertical: 10,
        gap: 4,
    },

    bubbleText:  { fontSize: 15, lineHeight: 21 },
    timeText:    { fontSize: 11, alignSelf: 'flex-end' },
    mediaBubble: { padding: 4 },
    mediaImage:  { width: 220, height: 160, borderRadius: 12 },
    videoPlayOverlay: {
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: 'rgba(0,0,0,0.25)',
        borderRadius: 12,
    },
    fileCard:    { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 180 },
    fileIcon:    { opacity: 0.85 },
    fileMeta:    { flex: 1 },
    fileName:    { fontSize: 14, fontWeight: '600' },
    fileInfo:    { fontSize: 11, marginTop: 2 },
    captionText: { fontSize: 13, lineHeight: 18, marginTop: 4 },

    voiceRow:       { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 180 },
    voiceTrack:     { flex: 1, height: 3, borderRadius: 1.5, opacity: 0.3, overflow: 'hidden' },
    voiceTrackFill: { height: 3, borderRadius: 1.5 },
    voiceDuration:  { fontSize: 11, fontVariant: ['tabular-nums'] },

    assistanceEyebrow:      { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 200 },
    assistanceEyebrowTxt:   { fontSize: 11, fontWeight: '700', letterSpacing: 0.3, textTransform: 'uppercase', opacity: 0.85 },
    assistanceWhen:         { fontSize: 12 },
    assistanceAcceptedRow:  { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
    assistanceAcceptedTxt:  { fontSize: 13, fontWeight: '600' },
    assistanceAcceptBtn: {
        alignSelf: 'flex-start',
        borderRadius: 100,
        borderWidth: 1.5,
        paddingHorizontal: 16,
        paddingVertical: 7,
        marginTop: 2,
    },
    assistanceAcceptTxt:   { fontSize: 13, fontWeight: '700' },
});
