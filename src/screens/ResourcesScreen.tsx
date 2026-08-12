import React, { useMemo, useState, useCallback, useRef, useEffect } from 'react';
import {
    View,
    Text,
    TouchableOpacity,
    StyleSheet,
    ScrollView,
    StatusBar,
    Modal,
    Alert,
    TextInput,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ActivityIndicator,
    Image,
    Dimensions,
} from 'react-native';
import { SafeAreaView, SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialIcons';
import { launchImageLibrary, launchCamera } from 'react-native-image-picker';
import DocumentPicker from 'react-native-document-picker';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../App';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { getCircleMembers } from '../utils/circleApi';
import {
    uploadWalletDoc,
    updateWalletDoc,
    deleteWalletDoc,
    getWalletFileUrl,
    tagToCategory,
    mimeToFileType,
    categoryToTag,
    pollWalletDocUntilParsed,
    CARD_TYPE_LABELS,
    CARD_TYPE_ICONS,
    makeBackOfNote,
    parseBackOfId,
    type WalletDocument,
    type WalletCardType,
    type WalletCardFields,
    type WalletOcrStatus,
    fetchAllMembersWalletDocs,
} from '../utils/walletApi';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const CARD_TILE_WIDTH = SCREEN_W * 0.72;
const CARD_TILE_HEIGHT = CARD_TILE_WIDTH / 1.586; // standard ID-card aspect ratio
const CARD_TILE_GAP = 12;

// Camera/library photos come back at full sensor resolution (often 8-12MP+) by default.
// Downscaling at capture keeps OCR legible while avoiding multi-megabyte base64 payloads
// and huge decoded bitmaps, which is what was causing scroll/close jank in card modals.
const PHOTO_MAX_DIMENSION = 1600;
const PHOTO_QUALITY = 0.7;

// ── Palettes ──────────────────────────────────────────────
const DARK = {
    bg:          '#191B21',
    card:        '#1E2028',
    border:      'rgba(255,255,255,0.07)',
    text:        '#FFFFFF',
    textSec:     '#6B7280',
    textDim:     '#374151',
    icon:        'rgba(255,255,255,0.78)',
    blue:        '#3B82F6',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    purple:      '#A78BFA',
    surface:     'rgba(255,255,255,0.05)',
    sheet:       '#23262F',
    input:       'rgba(255,255,255,0.06)',
    inputBorder: 'rgba(255,255,255,0.10)',
    placeholder: 'rgba(255,255,255,0.25)',
    pill:        'rgba(255,255,255,0.08)',
    pillActive:  '#FFFFFF',
    pillActiveFg:'#191B21',
    overlay:     'rgba(0,0,0,0.6)',
    tagBg:       'rgba(255,255,255,0.07)',
} as const;

const LIGHT = {
    bg:          '#f7f7f7',
    card:        '#ffffff',
    border:      'rgba(0,0,0,0.08)',
    text:        '#0F172A',
    textSec:     '#6B7280',
    textDim:     '#C4C8D0',
    icon:        'rgba(0,0,0,0.65)',
    blue:        '#3B82F6',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    purple:      '#A78BFA',
    surface:     'rgba(0,0,0,0.03)',
    sheet:       '#ffffff',
    input:       'rgba(0,0,0,0.04)',
    inputBorder: 'rgba(0,0,0,0.10)',
    placeholder: 'rgba(0,0,0,0.25)',
    pill:        'rgba(0,0,0,0.06)',
    pillActive:  '#0F172A',
    pillActiveFg:'#ffffff',
    overlay:     'rgba(0,0,0,0.45)',
    tagBg:       'rgba(0,0,0,0.06)',
} as const;

type Palette = typeof DARK;

// ── Types ─────────────────────────────────────────────────
type Category = 'All' | 'Medical' | 'ID & Insurance' | 'Legal' | 'Other';
type FileType = 'pdf' | 'image' | 'doc' | 'other';

interface ResourceDoc {
    id: string;
    name: string;
    category: Exclude<Category, 'All'>;
    type: FileType;
    size: string;
    date: string;
    uri?: string;
    tags: string[];
    cardType: WalletCardType | null;
    cardFields: WalletCardFields | null;
    ocrStatus: WalletOcrStatus | null;
    expirationDate: string | null;
    notes: string | null;
}

const CARD_TYPES: WalletCardType[] = ['dental', 'vision', 'medical', 'prescription', 'state_id', 'dr_license'];

// ── Helpers ── backend → local ────────────────────────────

function formatSizeBytes(bytes: number): string {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function mapWalletDoc(d: WalletDocument): ResourceDoc {
    return {
        id: d.id,
        name: d.title,
        category: tagToCategory(d.tags?.[0] ?? 'other'),
        type: mimeToFileType(d.mime_type ?? ''),
        size: d.file_size_bytes ? formatSizeBytes(d.file_size_bytes) : '—',
        date: new Date(d.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
        tags: d.tags ?? [],
        cardType: d.card_type,
        cardFields: d.card_fields,
        ocrStatus: d.ocr_status,
        expirationDate: d.expiration_date,
        notes: d.notes,
    };
}

function contentTypeFromFileType(type: FileType): string {
    switch (type) {
        case 'pdf':   return 'application/pdf';
        case 'image': return 'image/jpeg';
        case 'doc':   return 'application/msword';
        default:      return 'application/octet-stream';
    }
}

const CATEGORIES: Category[] = ['All', 'Medical', 'ID & Insurance', 'Legal', 'Other'];
const DOC_CATEGORIES: Exclude<Category, 'All'>[] = ['Medical', 'ID & Insurance', 'Legal', 'Other'];

// ── Helpers ───────────────────────────────────────────────
function fileIcon(type: FileType): string {
    switch (type) {
        case 'pdf':   return 'picture-as-pdf';
        case 'image': return 'image';
        case 'doc':   return 'description';
        default:      return 'insert-drive-file';
    }
}

function fileColor(type: FileType, T: Palette): string {
    switch (type) {
        case 'pdf':   return T.red;
        case 'image': return T.blue;
        case 'doc':   return T.blue;
        default:      return T.textSec;
    }
}

function categoryColor(cat: Exclude<Category, 'All'>, T: Palette): string {
    switch (cat) {
        case 'Medical':        return T.red;
        case 'ID & Insurance': return T.blue;
        case 'Legal':          return T.purple;
        case 'Other':          return T.amber;
    }
}

function cardTypeColor(cardType: WalletCardType, T: Palette): string {
    switch (cardType) {
        case 'dental':      return '#14B8A6';
        case 'vision':      return T.purple;
        case 'medical':     return T.red;
        case 'prescription':return T.green;
        case 'state_id':     return T.blue;
        case 'dr_license':   return '#6366F1';
        case 'business_card': return T.blue;
    }
}

function formatExpiration(dateStr: string | null): string | null {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', { month: '2-digit', year: '2-digit' });
}

// ── Props ─────────────────────────────────────────────────
type Props = {
    navigation: NativeStackNavigationProp<RootStackParamList, 'Resources'>;
};

// ── Screen ────────────────────────────────────────────────
export default function ResourcesScreen({ navigation }: Props) {
    const insets = useSafeAreaInsets();
    const { mode } = useTheme();
    const { activeMembership } = useAuth();
    const T = mode === 'light' ? (LIGHT as unknown as Palette) : DARK;
    const styles = useMemo(() => makeStyles(T), [T]);

    const [docs, setDocs] = useState<ResourceDoc[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeCategory, setActiveCategory] = useState<Category>('All');
    const [search, setSearch] = useState('');
    const [sheetVisible, setSheetVisible] = useState(false);
    const [renameDoc, setRenameDoc] = useState<ResourceDoc | null>(null);
    const [renameName, setRenameName] = useState('');
    const [uploading, setUploading] = useState(false);
    const [pendingDocs, setPendingDocs] = useState<ResourceDoc[]>([]);
    const [categoryPickVisible, setCategoryPickVisible] = useState(false);
    const [imageViewDoc, setImageViewDoc] = useState<ResourceDoc | null>(null);
    const [detailDoc, setDetailDoc] = useState<ResourceDoc | null>(null);
    const [cardDoc, setCardDoc] = useState<ResourceDoc | null>(null);
    const [cardDocBackUri, setCardDocBackUri] = useState<string | undefined>(undefined);
    const [scanFlowVisible, setScanFlowVisible] = useState(false);

    useEffect(() => {
        const orgId = activeMembership?.org_id;
        if (!orgId) { setLoading(false); return; }
        getCircleMembers(orgId)
            .then(members => fetchAllMembersWalletDocs(members.map(m => m.user_id)))
            .then(byMember => {
                const all = Object.values(byMember).flat();
                setDocs(all.map(mapWalletDoc));
            })
            .finally(() => setLoading(false));
    }, [activeMembership?.org_id]);

    /** Back-of-card photos are linked to their front doc via a `notes` marker and never shown standalone. */
    const backDocByFrontId = useMemo(() => {
        const map: Record<string, ResourceDoc> = {};
        for (const d of docs) {
            const frontId = parseBackOfId(d.notes);
            if (frontId) map[frontId] = d;
        }
        return map;
    }, [docs]);

    const backDocIds = useMemo(
        () => new Set(Object.values(backDocByFrontId).map(d => d.id)),
        [backDocByFrontId],
    );

    /** Scanned cards (front docs with a card type) render as visual tiles, not flat rows. */
    const cardDocs = useMemo(
        () => docs.filter(d => d.cardType != null && !backDocIds.has(d.id)),
        [docs, backDocIds],
    );

    const showCardCarousel = (activeCategory === 'All' || activeCategory === 'ID & Insurance')
        && cardDocs.length > 0
        && !search.trim();

    const filtered = useMemo(() => {
        const isSearching = search.trim().length > 0;
        // While searching, cards fall back into the flat list too (as plain rows) so they stay findable.
        let list = docs.filter(d => !backDocIds.has(d.id) && (isSearching || d.cardType == null));
        if (activeCategory !== 'All') list = list.filter(d => d.category === activeCategory);
        if (isSearching) {
            const q = search.toLowerCase();
            list = list.filter(d => d.name.toLowerCase().includes(q));
        }
        return list;
    }, [docs, backDocIds, activeCategory, search]);

    const deleteDoc = useCallback((id: string) => {
        const backDoc = backDocByFrontId[id];
        Alert.alert('Remove Document', 'Are you sure you want to remove this document?', [
            { text: 'Cancel', style: 'cancel' },
            {
                text: 'Remove',
                style: 'destructive',
                onPress: () => {
                    setDocs(prev => prev.filter(d => d.id !== id && d.id !== backDoc?.id));
                    deleteWalletDoc(id);
                    if (backDoc) deleteWalletDoc(backDoc.id);
                },
            },
        ]);
    }, [backDocByFrontId]);

    const startRename = useCallback((doc: ResourceDoc) => {
        setRenameDoc(doc);
        setRenameName(doc.name);
    }, []);

    const confirmRename = useCallback(() => {
        if (!renameDoc || !renameName.trim()) return;
        const trimmed = renameName.trim();
        setDocs(prev => prev.map(d => d.id === renameDoc.id ? { ...d, name: trimmed } : d));
        updateWalletDoc(renameDoc.id, { title: trimmed });
        setRenameDoc(null);
    }, [renameDoc, renameName]);

    const saveCardFields = useCallback(async (id: string, fields: WalletCardFields, expirationDate?: string) => {
        const updated = await updateWalletDoc(id, { cardFields: fields, expirationDate });
        if (updated) {
            const mapped = mapWalletDoc(updated);
            setDocs(prev => prev.map(d => d.id === id ? mapped : d));
            setCardDoc(prev => (prev && prev.id === id) ? { ...mapped, uri: prev.uri } : prev);
        }
        return updated;
    }, []);

    // Tracks which card is currently open so a slow image fetch can't land on the wrong modal
    // if the user opens/closes cards faster than the fetch resolves.
    const openCardIdRef = useRef<string | null>(null);

    const handleView = useCallback((doc: ResourceDoc) => {
        if (doc.cardType != null) {
            openCardIdRef.current = doc.id;
            const backDoc = backDocByFrontId[doc.id];

            // Show the card immediately; images stream in after so opening never blocks on
            // the front+back fetch/decode (that was the source of the modal-open lag).
            setCardDoc(doc);
            setCardDocBackUri(backDoc?.uri);

            if (!doc.uri) {
                getWalletFileUrl(doc.id).then(uri => {
                    if (openCardIdRef.current !== doc.id) return;
                    setCardDoc(prev => (prev && prev.id === doc.id) ? { ...prev, uri } : prev);
                });
            }
            if (backDoc && !backDoc.uri) {
                getWalletFileUrl(backDoc.id).then(uri => {
                    if (openCardIdRef.current !== doc.id) return;
                    setCardDocBackUri(uri);
                });
            }
        } else if (doc.type === 'image') {
            setImageViewDoc(doc);
            if (!doc.uri) {
                getWalletFileUrl(doc.id).then(uri => {
                    setImageViewDoc(prev => (prev && prev.id === doc.id) ? { ...prev, uri } : prev);
                });
            }
        } else {
            setDetailDoc(doc);
        }
    }, [backDocByFrontId]);

    const handleCardDocCreated = useCallback((doc: WalletDocument) => {
        setDocs(prev => [...prev, mapWalletDoc(doc)]);
    }, []);

    const handleCardDocUpdated = useCallback((doc: WalletDocument) => {
        setDocs(prev => prev.map(d => d.id === doc.id ? mapWalletDoc(doc) : d));
    }, []);

    const doUpload = useCallback(async (cat: Exclude<Category, 'All'>) => {
        if (pendingDocs.length === 0) return;
        const toUpload = [...pendingDocs];
        setPendingDocs([]);
        setUploading(true);
        try {
            const results = await Promise.all(
                toUpload.map(d => uploadWalletDoc({
                    title: d.name,
                    tags: [categoryToTag(cat)],
                    fileUri: d.uri ?? '',
                    filename: d.name,
                    contentType: contentTypeFromFileType(d.type),
                }))
            );
            const uploaded = results.filter(Boolean) as WalletDocument[];
            if (uploaded.length > 0) {
                setDocs(prev => [...prev, ...uploaded.map(mapWalletDoc)]);
            }
            if (uploaded.length < toUpload.length) {
                Alert.alert('Upload failed', 'Some documents could not be uploaded. Please try again.');
            }
        } finally {
            setUploading(false);
        }
    }, [pendingDocs]);

    const confirmCategory = useCallback((cat: Exclude<Category, 'All'>) => {
        setCategoryPickVisible(false);
        if (pendingDocs.length === 0) return;
        doUpload(cat);
    }, [pendingDocs, doUpload]);

    const cancelCategoryPick = useCallback(() => {
        setCategoryPickVisible(false);
        setPendingDocs([]);
    }, []);

    const pickFromLibrary = useCallback(() => {
        setSheetVisible(false);
        setTimeout(() => {
            launchImageLibrary({
                mediaType: 'mixed',
                selectionLimit: 0,
                maxWidth: PHOTO_MAX_DIMENSION,
                maxHeight: PHOTO_MAX_DIMENSION,
                quality: PHOTO_QUALITY,
            }, response => {
                if (response.didCancel || response.errorCode) return;
                const newDocs: ResourceDoc[] = (response.assets ?? []).map((asset, i) => ({
                    id: String(Date.now() + i),
                    name: asset.fileName ?? `Photo ${Date.now()}`,
                    category: 'Other' as Exclude<Category, 'All'>,
                    type: 'image' as FileType,
                    size: asset.fileSize ? `${(asset.fileSize / 1024 / 1024).toFixed(1)} MB` : '—',
                    date: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
                    uri: asset.uri,
                    tags: [],
                    cardType: null,
                    cardFields: null,
                    ocrStatus: null,
                    expirationDate: null,
                    notes: null,
                }));
                if (newDocs.length === 0) return;
                setPendingDocs(newDocs);
                setCategoryPickVisible(true);
            });
        }, 350);
    }, []);

    const pickFromCamera = useCallback(() => {
        setSheetVisible(false);
        setTimeout(() => {
            launchCamera({
                mediaType: 'photo',
                saveToPhotos: false,
                maxWidth: PHOTO_MAX_DIMENSION,
                maxHeight: PHOTO_MAX_DIMENSION,
                quality: PHOTO_QUALITY,
            }, response => {
                if (response.didCancel || response.errorCode) return;
                const asset = response.assets?.[0];
                if (!asset) return;
                const newDoc: ResourceDoc = {
                    id: String(Date.now()),
                    name: asset.fileName ?? `Scan ${Date.now()}`,
                    category: 'Other' as Exclude<Category, 'All'>,
                    type: 'image' as FileType,
                    size: asset.fileSize ? `${(asset.fileSize / 1024 / 1024).toFixed(1)} MB` : '—',
                    date: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
                    uri: asset.uri,
                    tags: [],
                    cardType: null,
                    cardFields: null,
                    ocrStatus: null,
                    expirationDate: null,
                    notes: null,
                };
                setPendingDocs([newDoc]);
                setCategoryPickVisible(true);
            });
        }, 350);
    }, []);

    const pickFromFiles = useCallback((allowedTypes: string[], fileType: FileType) => {
        setSheetVisible(false);
        setTimeout(() => {
            DocumentPicker.pick({ type: allowedTypes, allowMultiSelection: true })
                .then(results => {
                    const newDocs: ResourceDoc[] = results.map((result, i) => ({
                        id: String(Date.now() + i),
                        name: result.name ?? `File_${Date.now()}`,
                        category: 'Other' as Exclude<Category, 'All'>,
                        type: fileType,
                        size: result.size ? `${(result.size / 1024 / 1024).toFixed(1)} MB` : '—',
                        date: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
                        uri: result.uri,
                        tags: [],
                        cardType: null,
                        cardFields: null,
                        ocrStatus: null,
                        expirationDate: null,
                        notes: null,
                    }));
                    if (newDocs.length === 0) return;
                    setPendingDocs(newDocs);
                    setCategoryPickVisible(true);
                })
                .catch(err => {
                    if (!DocumentPicker.isCancel(err)) Alert.alert('Error', 'Could not open file picker.');
                });
        }, 350);
    }, []);

    return (
        <SafeAreaView style={styles.root} edges={['top']}>
            <StatusBar
                barStyle={mode === 'light' ? 'dark-content' : 'light-content'}
                backgroundColor={T.bg}
            />

            {/* ── Header / Search / Pills ─────────────────── */}
            <View style={{ backgroundColor: T.bg }}>
                <View style={staticStyles.header}>
                    <TouchableOpacity
                        onPress={() => navigation.goBack()}
                        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                        style={staticStyles.backBtn}>
                        <Icon name="arrow-back" size={22} color={T.icon} />
                    </TouchableOpacity>
                    <Text style={[staticStyles.headerTitle, { color: T.text }]}>Wallet</Text>
                    <View style={staticStyles.backBtn} />
                </View>

                <View style={styles.searchWrap}>
                    <Icon name="search" size={18} color={T.textSec} style={staticStyles.searchIcon} />
                    <TextInput
                        style={[staticStyles.searchInput, { color: T.text }]}
                        placeholder="Search documents…"
                        placeholderTextColor={T.placeholder}
                        value={search}
                        onChangeText={setSearch}
                        returnKeyType="search"
                    />
                    {search.length > 0 && (
                        <TouchableOpacity onPress={() => setSearch('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                            <Icon name="close" size={16} color={T.textSec} />
                        </TouchableOpacity>
                    )}
                </View>

                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={staticStyles.pillRow}>
                    {CATEGORIES.map(cat => {
                        const active = cat === activeCategory;
                        return (
                            <TouchableOpacity
                                key={cat}
                                style={[styles.pill, active && { backgroundColor: T.pillActive }]}
                                activeOpacity={0.7}
                                onPress={() => setActiveCategory(cat)}>
                                <Text style={[staticStyles.pillTxt, { color: active ? T.pillActiveFg : T.textSec }]}>
                                    {cat}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </ScrollView>
            </View>

            {/* ── Upload progress ─────────────────────────── */}
            {uploading && (
                <View style={styles.uploadBanner}>
                    <ActivityIndicator size="small" color={T.blue} />
                    <Text style={[staticStyles.uploadTxt, { color: T.textSec }]}>Uploading…</Text>
                </View>
            )}

            {/* ── Document list ───────────────────────────── */}
            <ScrollView
                contentContainerStyle={[staticStyles.listContent, { paddingBottom: insets.bottom + 100 }]}
                showsVerticalScrollIndicator={false}>
                {showCardCarousel && (
                    <View style={staticStyles.carouselSection}>
                        <Text style={[staticStyles.carouselTitle, { color: T.textSec }]}>Cards</Text>
                        <ScrollView
                            horizontal
                            showsHorizontalScrollIndicator={false}
                            decelerationRate="fast"
                            snapToInterval={CARD_TILE_WIDTH + CARD_TILE_GAP}
                            contentContainerStyle={staticStyles.carouselRow}>
                            {cardDocs.map(doc => (
                                <WalletCardTile key={doc.id} doc={doc} T={T} onPress={() => handleView(doc)} />
                            ))}
                        </ScrollView>
                    </View>
                )}
                {loading ? (
                    <View style={staticStyles.emptyWrap}>
                        <ActivityIndicator size="large" color={T.blue} />
                    </View>
                ) : filtered.length === 0 ? (
                    showCardCarousel ? null : (
                        <View style={staticStyles.emptyWrap}>
                            <Icon name="folder-open" size={48} color={T.textDim} />
                            <Text style={[staticStyles.emptyTxt, { color: T.textSec }]}>No documents yet</Text>
                            <Text style={[staticStyles.emptySub, { color: T.textDim }]}>
                                Tap + to upload medical records,{'\n'}IDs, insurance cards and more
                            </Text>
                        </View>
                    )
                ) : (
                    filtered.map(doc => (
                        <DocCard
                            key={doc.id}
                            doc={doc}
                            T={T}
                            styles={styles}
                            onDelete={() => deleteDoc(doc.id)}
                            onRename={() => startRename(doc)}
                            onView={() => handleView(doc)}
                        />
                    ))
                )}
            </ScrollView>

            {/* ── FAB ─────────────────────────────────────── */}
            <TouchableOpacity
                style={[staticStyles.fab, { bottom: insets.bottom + 28, backgroundColor: T.text }]}
                activeOpacity={0.85}
                onPress={() => setSheetVisible(true)}>
                <Icon name="add" size={26} color={T.bg} />
            </TouchableOpacity>

            {/* ── Upload Sheet ────────────────────────────── */}
            <Modal
                visible={sheetVisible}
                transparent
                animationType="slide"
                onRequestClose={() => setSheetVisible(false)}>
                <Pressable style={styles.overlay} onPress={() => setSheetVisible(false)}>
                    <Pressable style={styles.sheet}>
                        <View style={staticStyles.sheetHandle} />
                        <Text style={[staticStyles.sheetTitle, { color: T.text }]}>Add Document</Text>
                        <SheetRow icon="credit-card"        label="Scan a Card"    sub="Insurance, ID, license" T={T} onPress={() => { setSheetVisible(false); setTimeout(() => setScanFlowVisible(true), 350); }} />
                        <SheetRow icon="photo-library"     label="Photo Library"  sub="HEIC, JPG, PNG"     T={T} onPress={pickFromLibrary} />
                        <SheetRow icon="camera-alt"        label="Camera"         sub="Scan or photograph"  T={T} onPress={pickFromCamera} />
                        <SheetRow icon="picture-as-pdf"    label="PDF File"       sub=".pdf"                T={T} onPress={() => pickFromFiles([DocumentPicker.types.pdf], 'pdf')} />
                        <SheetRow icon="description"       label="Document"       sub=".docx, .doc, .txt"   T={T} onPress={() => pickFromFiles([DocumentPicker.types.doc, DocumentPicker.types.docx, DocumentPicker.types.plainText], 'doc')} />
                        <SheetRow icon="insert-drive-file" label="Other File"     sub="Any format"          T={T} onPress={() => pickFromFiles([DocumentPicker.types.allFiles], 'other')} />
                        <TouchableOpacity style={styles.cancelBtn} onPress={() => setSheetVisible(false)}>
                            <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Cancel</Text>
                        </TouchableOpacity>
                    </Pressable>
                </Pressable>
            </Modal>

            {/* ── Category Picker ──────────────────────────── */}
            <Modal
                visible={categoryPickVisible}
                transparent
                animationType="slide"
                onRequestClose={cancelCategoryPick}>
                <Pressable style={styles.overlay} onPress={cancelCategoryPick}>
                    <Pressable style={styles.sheet}>
                        <View style={staticStyles.sheetHandle} />
                        <Text style={[staticStyles.sheetTitle, { color: T.text }]}>Select Category</Text>
                        {DOC_CATEGORIES.map(cat => {
                            const color = categoryColor(cat, T);
                            return (
                                <TouchableOpacity
                                    key={cat}
                                    style={styles.catPickRow}
                                    activeOpacity={0.7}
                                    onPress={() => confirmCategory(cat)}>
                                    <View style={[staticStyles.catDot, { backgroundColor: color }]} />
                                    <Text style={[staticStyles.sheetRowLabel, { color: T.text, flex: 1 }]}>{cat}</Text>
                                    <Icon name="chevron-right" size={18} color={T.textDim} />
                                </TouchableOpacity>
                            );
                        })}
                        <TouchableOpacity style={styles.cancelBtn} onPress={cancelCategoryPick}>
                            <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Cancel</Text>
                        </TouchableOpacity>
                    </Pressable>
                </Pressable>
            </Modal>

            {/* ── Image Viewer ─────────────────────────────── */}
            <Modal
                visible={imageViewDoc !== null}
                transparent
                animationType="fade"
                onRequestClose={() => setImageViewDoc(null)}>
                <Pressable style={staticStyles.imageViewerBg} onPress={() => setImageViewDoc(null)}>
                    {imageViewDoc?.uri && (
                        <Image
                            source={{ uri: imageViewDoc.uri }}
                            style={staticStyles.imageViewerImg}
                            resizeMode="contain"
                        />
                    )}
                    <Text style={staticStyles.imageViewerName} numberOfLines={2}>
                        {imageViewDoc?.name}
                    </Text>
                    <TouchableOpacity
                        style={[staticStyles.imageViewerClose, { top: insets.top + 12 }]}
                        onPress={() => setImageViewDoc(null)}
                        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                        <Icon name="close" size={26} color="#fff" />
                    </TouchableOpacity>
                </Pressable>
            </Modal>

            {/* ── Doc Detail Sheet ─────────────────────────── */}
            <Modal
                visible={detailDoc !== null}
                transparent
                animationType="slide"
                onRequestClose={() => setDetailDoc(null)}>
                <Pressable style={styles.overlay} onPress={() => setDetailDoc(null)}>
                    <Pressable style={styles.sheet}>
                        <View style={staticStyles.sheetHandle} />
                        {detailDoc && (
                            <>
                                <View style={[staticStyles.detailIconWrap, { backgroundColor: fileColor(detailDoc.type, T) + '18' }]}>
                                    <Icon name={fileIcon(detailDoc.type)} size={36} color={fileColor(detailDoc.type, T)} />
                                </View>
                                <Text style={[staticStyles.detailName, { color: T.text }]} numberOfLines={2}>
                                    {detailDoc.name}
                                </Text>
                                <View style={[staticStyles.catTag, { backgroundColor: categoryColor(detailDoc.category, T) + '18', alignSelf: 'center', marginBottom: 8 }]}>
                                    <Text style={[staticStyles.catTagTxt, { color: categoryColor(detailDoc.category, T) }]}>
                                        {detailDoc.category}
                                    </Text>
                                </View>
                                <Text style={[staticStyles.detailMeta, { color: T.textSec }]}>
                                    {detailDoc.size} · Added {detailDoc.date}
                                </Text>
                                <Text style={[staticStyles.detailPreviewNote, { color: T.textDim }]}>
                                    Preview not available for this file type
                                </Text>
                            </>
                        )}
                        <TouchableOpacity style={styles.cancelBtn} onPress={() => setDetailDoc(null)}>
                            <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Close</Text>
                        </TouchableOpacity>
                    </Pressable>
                </Pressable>
            </Modal>

            {/* ── Rename Modal ─────────────────────────────── */}
            <Modal
                visible={renameDoc !== null}
                transparent
                animationType="fade"
                onRequestClose={() => setRenameDoc(null)}>
                <KeyboardAvoidingView
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                    style={{ flex: 1 }}>
                    <Pressable style={styles.overlay} onPress={() => setRenameDoc(null)}>
                        <Pressable style={styles.renameSheet}>
                            <Text style={[staticStyles.sheetTitle, { color: T.text }]}>Rename</Text>
                            <TextInput
                                style={styles.renameInput}
                                value={renameName}
                                onChangeText={setRenameName}
                                autoFocus
                                placeholderTextColor={T.placeholder}
                                selectionColor={T.blue}
                            />
                            <View style={staticStyles.renameActions}>
                                <TouchableOpacity style={styles.renameCancel} onPress={() => setRenameDoc(null)}>
                                    <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Cancel</Text>
                                </TouchableOpacity>
                                <TouchableOpacity style={styles.renameSave} onPress={confirmRename}>
                                    <Text style={[staticStyles.renameSaveTxt, { color: T.pillActiveFg }]}>Save</Text>
                                </TouchableOpacity>
                            </View>
                        </Pressable>
                    </Pressable>
                </KeyboardAvoidingView>
            </Modal>

            {/* ── Card Detail ───────────────────────────────── */}
            <WalletCardDetail
                doc={cardDoc}
                backImageUri={cardDocBackUri}
                T={T}
                styles={styles}
                onClose={() => { setCardDoc(null); setCardDocBackUri(undefined); }}
                onSave={saveCardFields}
                onViewImage={(doc, uri, name) => setImageViewDoc({ ...doc, uri, name })}
            />

            {/* ── Guided Card Scan Flow ─────────────────────── */}
            <CardScanFlow
                visible={scanFlowVisible}
                T={T}
                styles={styles}
                onClose={() => setScanFlowVisible(false)}
                onDocCreated={handleCardDocCreated}
                onDocUpdated={handleCardDocUpdated}
                onSaveFields={saveCardFields}
            />
        </SafeAreaView>
    );
}

// ── Doc Card ──────────────────────────────────────────────
function DocCard({
    doc,
    T,
    styles,
    onDelete,
    onRename,
    onView,
}: {
    doc: ResourceDoc;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
    onDelete: () => void;
    onRename: () => void;
    onView: () => void;
}) {
    const menuBtnRef = useRef<View>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [menuY, setMenuY] = useState(80);
    const color = fileColor(doc.type, T);
    const catColor = categoryColor(doc.category, T);

    const handleMenuPress = useCallback(() => {
        menuBtnRef.current?.measureInWindow((_x, y, _w, h) => {
            setMenuY(y + h + 4);
            setMenuOpen(true);
        });
    }, []);

    return (
        <TouchableOpacity style={styles.card} onPress={onView} activeOpacity={0.7}>
            <View style={[staticStyles.fileIconWrap, { backgroundColor: color + '18' }]}>
                <Icon name={fileIcon(doc.type)} size={24} color={color} />
            </View>

            <View style={staticStyles.cardBody}>
                <Text style={[staticStyles.docName, { color: T.text }]} numberOfLines={1}>
                    {doc.name}
                </Text>
                <View style={staticStyles.docMeta}>
                    <View style={[staticStyles.catTag, { backgroundColor: catColor + '18' }]}>
                        <Text style={[staticStyles.catTagTxt, { color: catColor }]}>{doc.category}</Text>
                    </View>
                    {doc.ocrStatus === 'pending' && (
                        <View style={[staticStyles.catTag, { backgroundColor: T.blue + '18', flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                            <ActivityIndicator size="small" color={T.blue} />
                            <Text style={[staticStyles.catTagTxt, { color: T.blue }]}>Reading…</Text>
                        </View>
                    )}
                    {doc.ocrStatus === 'needs_review' && (
                        <View style={[staticStyles.catTag, { backgroundColor: T.amber + '18' }]}>
                            <Text style={[staticStyles.catTagTxt, { color: T.amber }]}>Needs review</Text>
                        </View>
                    )}
                    <Text style={[staticStyles.docSize, { color: T.textSec }]}>{doc.size} · {doc.date}</Text>
                </View>
            </View>

            <View ref={menuBtnRef} collapsable={false}>
                <TouchableOpacity
                    onPress={handleMenuPress}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                    <Icon name="more-vert" size={20} color={T.textSec} />
                </TouchableOpacity>
            </View>

            {menuOpen && (
                <Modal transparent animationType="fade" onRequestClose={() => setMenuOpen(false)}>
                    <Pressable style={{ flex: 1 }} onPress={() => setMenuOpen(false)}>
                        <View style={[staticStyles.menuCard, { backgroundColor: T.sheet, borderColor: T.border, top: menuY }]}>
                            <TouchableOpacity style={staticStyles.menuItem} onPress={() => { setMenuOpen(false); onView(); }}>
                                <Icon name="visibility" size={18} color={T.icon} />
                                <Text style={[staticStyles.menuTxt, { color: T.text }]}>View</Text>
                            </TouchableOpacity>
                            <View style={[staticStyles.menuDiv, { backgroundColor: T.border }]} />
                            <TouchableOpacity style={staticStyles.menuItem} onPress={() => { setMenuOpen(false); onRename(); }}>
                                <Icon name="edit" size={18} color={T.icon} />
                                <Text style={[staticStyles.menuTxt, { color: T.text }]}>Rename</Text>
                            </TouchableOpacity>
                            <View style={[staticStyles.menuDiv, { backgroundColor: T.border }]} />
                            <TouchableOpacity style={staticStyles.menuItem} onPress={() => { setMenuOpen(false); onDelete(); }}>
                                <Icon name="delete-outline" size={18} color={T.red} />
                                <Text style={[staticStyles.menuTxt, { color: T.red }]}>Remove</Text>
                            </TouchableOpacity>
                        </View>
                    </Pressable>
                </Modal>
            )}
        </TouchableOpacity>
    );
}

// ── Shared card-fields form state ────────────────────────
/** Local edit state for a card's parsed fields, shared by the scan-flow review step and the card detail's edit mode. */
function useCardFieldsForm(doc: ResourceDoc | null) {
    const [fields, setFields] = useState<WalletCardFields>({});
    const [expiration, setExpiration] = useState('');
    // Once the user edits anything, a late-arriving background OCR patch (same doc.id,
    // new cardFields) must not overwrite what they typed — only fresh docs auto-fill.
    const touchedRef = useRef(false);

    useEffect(() => {
        touchedRef.current = false;
    }, [doc?.id]);

    useEffect(() => {
        if (touchedRef.current) return;
        const initial = doc?.cardFields ?? {};
        const initialCardholders = initial.cardholders && initial.cardholders.length > 0
            ? initial.cardholders
            : (initial.cardholder_name ? [initial.cardholder_name] : ['']);
        setFields({ ...initial, cardholders: initialCardholders });
        setExpiration(doc?.expirationDate ?? '');
    }, [doc?.id, doc?.cardFields, doc?.expirationDate]);

    const setField = useCallback((key: keyof WalletCardFields, value: string) => {
        touchedRef.current = true;
        setFields(prev => ({ ...prev, [key]: value }));
    }, []);

    const setMiscField = useCallback((key: string, value: string) => {
        touchedRef.current = true;
        setFields(prev => ({ ...prev, misc: { ...(prev.misc ?? {}), [key]: value } }));
    }, []);

    const cardholders = useMemo(
        () => (fields.cardholders && fields.cardholders.length > 0 ? fields.cardholders : ['']),
        [fields.cardholders],
    );

    const setCardholder = useCallback((index: number, value: string) => {
        touchedRef.current = true;
        setFields(prev => {
            const next = [...(prev.cardholders ?? [''])];
            next[index] = value;
            return { ...prev, cardholders: next };
        });
    }, []);

    const addCardholder = useCallback(() => {
        touchedRef.current = true;
        setFields(prev => ({ ...prev, cardholders: [...(prev.cardholders ?? ['']), ''] }));
    }, []);

    const removeCardholder = useCallback((index: number) => {
        touchedRef.current = true;
        setFields(prev => {
            const next = [...(prev.cardholders ?? [''])];
            next.splice(index, 1);
            return { ...prev, cardholders: next.length > 0 ? next : [''] };
        });
    }, []);

    const setExpirationTouched = useCallback((value: string) => {
        touchedRef.current = true;
        setExpiration(value);
    }, []);

    const buildFinalFields = useCallback((): WalletCardFields => {
        const cleaned = cardholders.map(n => n.trim()).filter(Boolean);
        return { ...fields, cardholders: cleaned, cardholder_name: cleaned[0] ?? null };
    }, [fields, cardholders]);

    return {
        fields,
        expiration,
        setExpiration: setExpirationTouched,
        setField,
        setMiscField,
        cardholders,
        setCardholder,
        addCardholder,
        removeCardholder,
        buildFinalFields,
        // Reflects touchedRef as of the last render; a field edit always triggers a state
        // update in the same tick, so this is never stale by the time it's read.
        touched: touchedRef.current,
    };
}

type CardFieldsFormState = ReturnType<typeof useCardFieldsForm>;

function CardFieldsForm({
    form,
    unverified,
    T,
    styles,
}: {
    form: CardFieldsFormState;
    unverified: string[];
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
}) {
    const isUnverified = (path: string) => unverified.includes(path);
    const miscEntries = Object.entries(form.fields.misc ?? {});

    return (
        <>
            <CardFieldInput label="Card name" value={form.fields.name ?? ''} onChangeText={v => form.setField('name', v)} T={T} styles={styles} lowConfidence={isUnverified('name')} />
            <CardFieldInput label="Provider" value={form.fields.provider_name ?? ''} onChangeText={v => form.setField('provider_name', v)} T={T} styles={styles} lowConfidence={isUnverified('provider_name')} />

            <View style={staticStyles.cardFieldWrap}>
                <View style={staticStyles.cardFieldLabelRow}>
                    <Text style={[staticStyles.cardFieldLabel, { color: T.textSec }]}>
                        {form.cardholders.length > 1 ? 'Cardholders' : 'Cardholder name'}
                    </Text>
                </View>
                {form.cardholders.map((name, i) => (
                    <View key={i} style={staticStyles.cardholderRow}>
                        <TextInput
                            style={[
                                styles.renameInput,
                                staticStyles.cardFieldInput,
                                { flex: 1 },
                                isUnverified(`cardholders[${i}]`) && { borderColor: T.amber },
                            ]}
                            value={name}
                            onChangeText={v => form.setCardholder(i, v)}
                            placeholderTextColor={T.placeholder}
                            selectionColor={T.blue}
                        />
                        {isUnverified(`cardholders[${i}]`) && (
                            <Icon name="error-outline" size={16} color={T.amber} />
                        )}
                        {form.cardholders.length > 1 && (
                            <TouchableOpacity onPress={() => form.removeCardholder(i)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                <Icon name="close" size={18} color={T.textSec} />
                            </TouchableOpacity>
                        )}
                    </View>
                ))}
                <TouchableOpacity style={staticStyles.addCardholderBtn} onPress={form.addCardholder}>
                    <Icon name="add" size={16} color={T.blue} />
                    <Text style={[staticStyles.addCardholderTxt, { color: T.blue }]}>Add family member</Text>
                </TouchableOpacity>
            </View>

            <CardFieldInput label="ID type" value={form.fields.id_type ?? ''} onChangeText={v => form.setField('id_type', v)} T={T} styles={styles} lowConfidence={isUnverified('id_type')} />
            <CardFieldInput label="ID number" value={form.fields.id_value ?? ''} onChangeText={v => form.setField('id_value', v)} T={T} styles={styles} lowConfidence={isUnverified('id_value')} />
            <CardFieldInput label="Group number" value={form.fields.group_number ?? ''} onChangeText={v => form.setField('group_number', v)} T={T} styles={styles} lowConfidence={isUnverified('group_number')} />
            <CardFieldInput label="Expiration date (YYYY-MM-DD)" value={form.expiration} onChangeText={form.setExpiration} T={T} styles={styles} lowConfidence={isUnverified('expiration_date')} />

            {miscEntries.map(([key, value]) => (
                <CardFieldInput
                    key={key}
                    label={key.replace(/_/g, ' ')}
                    value={value ?? ''}
                    onChangeText={v => form.setMiscField(key, v)}
                    T={T}
                    styles={styles}
                    lowConfidence={isUnverified(`misc.${key}`)}
                />
            ))}
        </>
    );
}

// ── Wallet Card Tile (carousel) ───────────────────────────
function WalletCardTile({ doc, T, onPress }: { doc: ResourceDoc; T: Palette; onPress: () => void }) {
    if (!doc.cardType) return null;
    const color = cardTypeColor(doc.cardType, T);
    const holder = doc.cardFields?.cardholders?.[0] ?? doc.cardFields?.cardholder_name;
    const exp = formatExpiration(doc.expirationDate);

    return (
        <TouchableOpacity activeOpacity={0.85} onPress={onPress} style={[staticStyles.cardTile, { backgroundColor: color }]}>
            <View style={staticStyles.cardFaceTopRow}>
                <Icon name={CARD_TYPE_ICONS[doc.cardType]} size={22} color="#fff" />
                {exp && <Text style={staticStyles.cardFaceExp}>Exp {exp}</Text>}
            </View>
            <View style={{ flex: 1 }} />
            <Text style={staticStyles.cardTileLabel} numberOfLines={1}>{CARD_TYPE_LABELS[doc.cardType]}</Text>
            {holder ? <Text style={staticStyles.cardTileHolder} numberOfLines={1}>{holder}</Text> : null}
        </TouchableOpacity>
    );
}

// ── Wallet Card Detail ────────────────────────────────────
function DetailRow({ label, value, T }: { label: string; value: string | null | undefined; T: Palette }) {
    if (!value) return null;
    return (
        <View style={staticStyles.detailRow}>
            <Text style={[staticStyles.detailRowLabel, { color: T.textSec }]}>{label}</Text>
            <Text style={[staticStyles.detailRowValue, { color: T.text }]} numberOfLines={3}>{value}</Text>
        </View>
    );
}

function WalletCardDetail({
    doc,
    backImageUri,
    T,
    styles,
    onClose,
    onSave,
    onViewImage,
}: {
    doc: ResourceDoc | null;
    backImageUri?: string;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
    onClose: () => void;
    onSave: (id: string, fields: WalletCardFields, expirationDate?: string) => Promise<WalletDocument | null>;
    onViewImage: (doc: ResourceDoc, uri: string, name: string) => void;
}) {
    const [editing, setEditing] = useState(false);
    const [saving, setSaving] = useState(false);
    const form = useCardFieldsForm(doc);

    useEffect(() => { setEditing(false); }, [doc?.id]);

    if (!doc || !doc.cardType) return null;

    const unverified = doc.cardFields?.unverified_fields ?? [];
    const color = cardTypeColor(doc.cardType, T);
    const holders = form.cardholders.filter(Boolean);
    const exp = formatExpiration(doc.expirationDate);
    const expFull = doc.expirationDate
        ? new Date(doc.expirationDate).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
        : null;
    const miscEntries = Object.entries(form.fields.misc ?? {});

    const handleSave = async () => {
        setSaving(true);
        try {
            await onSave(doc.id, form.buildFinalFields(), form.expiration || undefined);
            setEditing(false);
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal visible transparent animationType="slide" onRequestClose={onClose}>
            <Pressable style={styles.overlay} onPress={onClose}>
                <Pressable style={[styles.sheet, staticStyles.cardSheet]}>
                    <ScrollView showsVerticalScrollIndicator={false}>
                        <View style={staticStyles.sheetHandle} />

                        <View style={[staticStyles.cardFace, { backgroundColor: color }]}>
                            <View style={staticStyles.cardFaceTopRow}>
                                <Icon name={CARD_TYPE_ICONS[doc.cardType]} size={26} color="#fff" />
                                {exp && <Text style={staticStyles.cardFaceExp}>Exp {exp}</Text>}
                            </View>
                            <View style={{ flex: 1 }} />
                            <Text style={staticStyles.cardFaceLabel} numberOfLines={1}>{CARD_TYPE_LABELS[doc.cardType]}</Text>
                            {holders[0] ? <Text style={staticStyles.cardFaceHolder} numberOfLines={1}>{holders[0]}</Text> : null}
                        </View>

                        <View style={staticStyles.cardDetailHeaderRow}>
                            <Text style={[staticStyles.sheetTitle, { color: T.text, marginBottom: 0, flex: 1 }]} numberOfLines={1}>
                                {doc.name}
                            </Text>
                            <TouchableOpacity onPress={() => setEditing(v => !v)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                                <Icon name={editing ? 'close' : 'edit'} size={20} color={T.blue} />
                            </TouchableOpacity>
                        </View>

                        {doc.ocrStatus === 'pending' && (
                            <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.blue + '15' }]}>
                                <ActivityIndicator size="small" color={T.blue} />
                                <Text style={[staticStyles.cardStatusTxt, { color: T.blue }]}>Reading card details…</Text>
                            </View>
                        )}
                        {doc.ocrStatus === 'needs_review' && !editing && (
                            <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.amber + '15' }]}>
                                <Icon name="error-outline" size={16} color={T.amber} />
                                <Text style={[staticStyles.cardStatusTxt, { color: T.amber }]}>Some fields need your confirmation — tap edit to fix</Text>
                            </View>
                        )}

                        {editing ? (
                            <>
                                <CardFieldsForm form={form} unverified={unverified} T={T} styles={styles} />
                                <View style={staticStyles.renameActions}>
                                    <TouchableOpacity style={styles.renameCancel} onPress={() => setEditing(false)}>
                                        <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Cancel</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity style={styles.renameSave} onPress={handleSave} disabled={saving}>
                                        {saving
                                            ? <ActivityIndicator size="small" color={T.pillActiveFg} />
                                            : <Text style={[staticStyles.renameSaveTxt, { color: T.pillActiveFg }]}>Save</Text>}
                                    </TouchableOpacity>
                                </View>
                            </>
                        ) : (
                            <>
                                <View style={staticStyles.detailListWrap}>
                                    <DetailRow label="Provider" value={form.fields.provider_name} T={T} />
                                    <DetailRow label="ID number" value={form.fields.id_value} T={T} />
                                    <DetailRow label="Group number" value={form.fields.group_number} T={T} />
                                    <DetailRow label="Expiration" value={expFull} T={T} />
                                    <DetailRow label={holders.length > 1 ? 'Cardholders' : 'Cardholder'} value={holders.join(', ')} T={T} />
                                    {miscEntries.map(([key, value]) => (
                                        <DetailRow key={key} label={key.replace(/_/g, ' ')} value={value} T={T} />
                                    ))}
                                </View>

                                <Text style={[staticStyles.cardImagesTitle, { color: T.textSec }]}>Card Images</Text>
                                <View style={staticStyles.cardImagesRow}>
                                    {doc.uri ? (
                                        <TouchableOpacity
                                            style={staticStyles.cardImageThumbWrap}
                                            onPress={() => onViewImage(doc, doc.uri!, `${doc.name} — Front`)}>
                                            <Image source={{ uri: doc.uri }} style={staticStyles.cardImageThumb} resizeMode="cover" />
                                            <Text style={[staticStyles.cardImageThumbLabel, { color: T.textSec }]}>Front</Text>
                                        </TouchableOpacity>
                                    ) : (
                                        <View style={staticStyles.cardImageThumbWrap}>
                                            <View style={[staticStyles.cardImageThumb, staticStyles.cardImageThumbLoading, { backgroundColor: T.surface }]}>
                                                <ActivityIndicator size="small" color={T.textSec} />
                                            </View>
                                        </View>
                                    )}
                                    {backImageUri && (
                                        <TouchableOpacity
                                            style={staticStyles.cardImageThumbWrap}
                                            onPress={() => onViewImage(doc, backImageUri, `${doc.name} — Back`)}>
                                            <Image source={{ uri: backImageUri }} style={staticStyles.cardImageThumb} resizeMode="cover" />
                                            <Text style={[staticStyles.cardImageThumbLabel, { color: T.textSec }]}>Back</Text>
                                        </TouchableOpacity>
                                    )}
                                </View>

                                <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
                                    <Text style={[staticStyles.cancelTxt, { color: T.textSec }]}>Close</Text>
                                </TouchableOpacity>
                            </>
                        )}
                    </ScrollView>
                </Pressable>
            </Pressable>
        </Modal>
    );
}

// ── Guided Card Scan Flow ─────────────────────────────────
type ScanStep = 'type' | 'front-intro' | 'front-confirm' | 'back-intro' | 'back-confirm' | 'review';

function CardScanFlow({
    visible,
    T,
    styles,
    onClose,
    onDocCreated,
    onDocUpdated,
    onSaveFields,
}: {
    visible: boolean;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
    onClose: () => void;
    /** A brand-new front or back doc was uploaded — append it to the gallery. */
    onDocCreated: (doc: WalletDocument) => void;
    /** An existing doc (already added via onDocCreated) got its backend-parsed fields — patch it in. */
    onDocUpdated: (doc: WalletDocument) => void;
    onSaveFields: (id: string, fields: WalletCardFields, expirationDate?: string) => Promise<WalletDocument | null>;
}) {
    const [step, setStep] = useState<ScanStep>('type');
    const [cardType, setCardType] = useState<WalletCardType | null>(null);
    const [frontUri, setFrontUri] = useState<string | null>(null);
    const [backUri, setBackUri] = useState<string | null>(null);
    const [frontDoc, setFrontDoc] = useState<WalletDocument | null>(null);
    const [frontUploading, setFrontUploading] = useState(false);
    const [backUploading, setBackUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const frontUploadPromiseRef = useRef<Promise<WalletDocument | null> | null>(null);

    const frontResourceDoc = useMemo(() => (frontDoc ? mapWalletDoc(frontDoc) : null), [frontDoc]);
    const form = useCardFieldsForm(frontResourceDoc);

    const reset = useCallback(() => {
        setStep('type');
        setCardType(null);
        setFrontUri(null);
        setBackUri(null);
        setFrontDoc(null);
        setFrontUploading(false);
        setBackUploading(false);
        setError(null);
        frontUploadPromiseRef.current = null;
    }, []);

    useEffect(() => {
        if (!visible) reset();
    }, [visible, reset]);

    const handleClose = useCallback(() => {
        onClose();
    }, [onClose]);

    const openCamera = useCallback((onCaptured: (uri: string) => void) => {
        launchCamera({
            mediaType: 'photo',
            saveToPhotos: false,
            maxWidth: PHOTO_MAX_DIMENSION,
            maxHeight: PHOTO_MAX_DIMENSION,
            quality: PHOTO_QUALITY,
        }, response => {
            if (response.didCancel || response.errorCode) return;
            const uri = response.assets?.[0]?.uri;
            if (uri) onCaptured(uri);
        });
    }, []);

    /** Kicked off the moment the front photo is confirmed, so it overlaps with the user flipping the card over. */
    const startFrontUpload = useCallback((uri: string, ct: WalletCardType) => {
        setError(null);
        setFrontUploading(true);
        const title = CARD_TYPE_LABELS[ct];
        // The backend's Vertex/Gemini pipeline OCRs the image itself — no need to extract
        // text on-device first, just hand it the photo.
        const promise = uploadWalletDoc({
            title,
            tags: ['id_insurance'],
            fileUri: uri,
            filename: `${title}-front.jpg`,
            contentType: 'image/jpeg',
            cardType: ct,
        });
        frontUploadPromiseRef.current = promise;
        promise.then(front => {
            setFrontUploading(false);
            if (!front) {
                setError("Something went wrong saving this card. Please try again.");
                return;
            }
            setFrontDoc(front);
            onDocCreated(front);
            if (front.ocr_status === 'pending') {
                pollWalletDocUntilParsed(front.id).then(parsed => {
                    if (!parsed) return;
                    setFrontDoc(parsed);
                    onDocUpdated(parsed);
                });
            }
        });
    }, [onDocCreated, onDocUpdated]);

    const startBackUpload = useCallback(async (uri: string) => {
        if (!cardType) return;
        setBackUploading(true);
        try {
            const front = frontDoc ?? await frontUploadPromiseRef.current;
            if (!front) throw new Error('front not ready');
            const title = CARD_TYPE_LABELS[cardType];
            const back = await uploadWalletDoc({
                title: `${title} — Back`,
                tags: ['id_insurance'],
                fileUri: uri,
                filename: `${title}-back.jpg`,
                contentType: 'image/jpeg',
                cardType,
                notes: makeBackOfNote(front.id),
            });
            if (!back) throw new Error('back upload failed');
            onDocCreated(back);
        } catch (e) {
            console.log('[CardScanFlow] back upload failed:', e);
            Alert.alert('Back photo not saved', 'Something went wrong saving the back photo, but the front of your card was saved.');
        } finally {
            setBackUploading(false);
            setStep('review');
        }
    }, [cardType, frontDoc, onDocCreated]);

    const handleReviewSave = useCallback(async () => {
        // Nothing to persist: the user hasn't edited anything and the backend parse is still
        // running, so sending the still-blank form now would race the parse's own write and
        // could clobber it. Just close — onDocUpdated will patch the parsed fields in later.
        if (!frontDoc || (!form.touched && frontDoc.ocr_status === 'pending')) {
            handleClose();
            return;
        }
        setSaving(true);
        try {
            await onSaveFields(frontDoc.id, form.buildFinalFields(), form.expiration || undefined);
        } finally {
            setSaving(false);
            handleClose();
        }
    }, [frontDoc, form, onSaveFields, handleClose]);

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={handleClose}>
            {/* A Modal is a new native root, so the outer SafeAreaProvider's measurements don't
                reach here — re-provide it so SafeAreaView below gets this window's real insets. */}
            <SafeAreaProvider>
            <SafeAreaView style={[staticStyles.scanFlowRoot, { backgroundColor: T.bg }]}>
                <View style={staticStyles.scanFlowHeader}>
                    <TouchableOpacity
                        style={staticStyles.scanFlowCloseBtn}
                        onPress={handleClose}
                        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
                        <Icon name="close" size={24} color={T.icon} />
                    </TouchableOpacity>
                </View>

                {step === 'type' && (
                    <ScrollView contentContainerStyle={staticStyles.scanTypeContent} showsVerticalScrollIndicator={false}>
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>What kind of card?</Text>
                        <View style={staticStyles.scanTypeRow}>
                            {CARD_TYPES.map(ct => (
                                <TouchableOpacity
                                    key={ct}
                                    style={[staticStyles.scanTypeTile, { backgroundColor: T.surface, borderColor: T.border }]}
                                    activeOpacity={0.7}
                                    onPress={() => { setCardType(ct); setStep('front-intro'); }}>
                                    <View style={[staticStyles.scanTypeIconWrap, { backgroundColor: cardTypeColor(ct, T) }]}>
                                        <Icon name={CARD_TYPE_ICONS[ct]} size={24} color="#fff" />
                                    </View>
                                    <Text style={[staticStyles.scanTypeLabel, { color: T.text }]}>{CARD_TYPE_LABELS[ct]}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                    </ScrollView>
                )}

                {step === 'front-intro' && cardType && (
                    <View style={staticStyles.scanIntroWrap}>
                        <View style={[staticStyles.scanCardOutline, { borderColor: T.textDim }]}>
                            <Icon name={CARD_TYPE_ICONS[cardType]} size={40} color={T.textDim} />
                        </View>
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>Scan the Front</Text>
                        <Text style={[staticStyles.scanSubtitle, { color: T.textSec }]}>
                            Lay the card on a flat surface and make sure all four corners are visible.
                        </Text>
                        <TouchableOpacity
                            style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive }]}
                            onPress={() => openCamera(uri => { setFrontUri(uri); setStep('front-confirm'); })}>
                            <Icon name="camera-alt" size={18} color={T.pillActiveFg} />
                            <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Open Camera</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {step === 'front-confirm' && frontUri && cardType && (
                    <View style={staticStyles.scanIntroWrap}>
                        <Image source={{ uri: frontUri }} style={staticStyles.scanThumbPreview} resizeMode="cover" />
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>Look Good?</Text>
                        <Text style={[staticStyles.scanSubtitle, { color: T.textSec }]}>
                            Make sure the text is sharp and all four corners are visible.
                        </Text>
                        <TouchableOpacity
                            style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive }]}
                            onPress={() => { startFrontUpload(frontUri, cardType); setStep('back-intro'); }}>
                            <Icon name="check" size={18} color={T.pillActiveFg} />
                            <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Use This Photo</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={staticStyles.scanSkipBtn} onPress={() => openCamera(setFrontUri)}>
                            <Text style={[staticStyles.scanSkipTxt, { color: T.textSec }]}>Retake</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {step === 'back-intro' && (
                    <View style={staticStyles.scanIntroWrap}>
                        {frontUri && <Image source={{ uri: frontUri }} style={staticStyles.scanThumbPreview} resizeMode="cover" />}
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>Scan the Back</Text>
                        <Text style={[staticStyles.scanSubtitle, { color: T.textSec }]}>
                            Flip the card over. Skip this if there's nothing on the back.
                        </Text>
                        <TouchableOpacity
                            style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive }]}
                            onPress={() => openCamera(uri => { setBackUri(uri); setStep('back-confirm'); })}>
                            <Icon name="camera-alt" size={18} color={T.pillActiveFg} />
                            <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Open Camera</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={staticStyles.scanSkipBtn} onPress={() => { setBackUri(null); setStep('review'); }}>
                            <Text style={[staticStyles.scanSkipTxt, { color: T.textSec }]}>Skip — no back needed</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {step === 'back-confirm' && backUri && (
                    <View style={staticStyles.scanIntroWrap}>
                        <Image source={{ uri: backUri }} style={staticStyles.scanThumbPreview} resizeMode="cover" />
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>Look Good?</Text>
                        <Text style={[staticStyles.scanSubtitle, { color: T.textSec }]}>
                            Make sure the text is sharp and all four corners are visible.
                        </Text>
                        <TouchableOpacity
                            style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive }]}
                            onPress={() => startBackUpload(backUri)}
                            disabled={backUploading}>
                            {backUploading ? (
                                <ActivityIndicator size="small" color={T.pillActiveFg} />
                            ) : (
                                <>
                                    <Icon name="check" size={18} color={T.pillActiveFg} />
                                    <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Use This Photo</Text>
                                </>
                            )}
                        </TouchableOpacity>
                        <TouchableOpacity style={staticStyles.scanSkipBtn} onPress={() => openCamera(setBackUri)} disabled={backUploading}>
                            <Text style={[staticStyles.scanSkipTxt, { color: T.textSec }]}>Retake</Text>
                        </TouchableOpacity>
                    </View>
                )}

                {step === 'review' && (
                    <ScrollView contentContainerStyle={staticStyles.scanReviewContent} showsVerticalScrollIndicator={false}>
                        <Text style={[staticStyles.scanTitle, { color: T.text }]}>Review & Save</Text>
                        <View style={staticStyles.scanReviewThumbRow}>
                            {frontUri && <Image source={{ uri: frontUri }} style={staticStyles.scanReviewThumb} resizeMode="cover" />}
                            {backUri && <Image source={{ uri: backUri }} style={staticStyles.scanReviewThumb} resizeMode="cover" />}
                        </View>

                        {!frontDoc && frontUploading && (
                            <>
                                <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.blue + '15' }]}>
                                    <ActivityIndicator size="small" color={T.blue} />
                                    <Text style={[staticStyles.cardStatusTxt, { color: T.blue }]}>
                                        Saving your card — feel free to leave this screen, we'll finish automatically.
                                    </Text>
                                </View>
                                <TouchableOpacity
                                    style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive, marginBottom: 20 }]}
                                    onPress={handleClose}>
                                    <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Done</Text>
                                </TouchableOpacity>
                            </>
                        )}

                        {!frontDoc && error && (
                            <>
                                <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.red + '15' }]}>
                                    <Icon name="error-outline" size={16} color={T.red} />
                                    <Text style={[staticStyles.cardStatusTxt, { color: T.red }]}>{error}</Text>
                                </View>
                                {frontUri && cardType && (
                                    <TouchableOpacity
                                        style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive, marginBottom: 20 }]}
                                        onPress={() => startFrontUpload(frontUri, cardType)}>
                                        <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>Try Again</Text>
                                    </TouchableOpacity>
                                )}
                            </>
                        )}

                        {frontDoc && (
                            <>
                                {frontDoc.ocr_status === 'pending' && (
                                    <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.blue + '15' }]}>
                                        <ActivityIndicator size="small" color={T.blue} />
                                        <Text style={[staticStyles.cardStatusTxt, { color: T.blue }]}>
                                            Parsing & saving your card — feel free to leave this screen, we'll finish automatically.
                                        </Text>
                                    </View>
                                )}
                                {frontDoc.ocr_status === 'needs_review' && (
                                    <View style={[staticStyles.cardStatusBanner, { backgroundColor: T.amber + '15' }]}>
                                        <Icon name="error-outline" size={16} color={T.amber} />
                                        <Text style={[staticStyles.cardStatusTxt, { color: T.amber }]}>Some fields need your confirmation</Text>
                                    </View>
                                )}
                                <CardFieldsForm form={form} unverified={frontDoc.card_fields?.unverified_fields ?? []} T={T} styles={styles} />
                                <TouchableOpacity
                                    style={[staticStyles.scanPrimaryBtn, { backgroundColor: T.pillActive, marginTop: 8 }]}
                                    onPress={handleReviewSave}
                                    disabled={saving}>
                                    {saving
                                        ? <ActivityIndicator size="small" color={T.pillActiveFg} />
                                        : (
                                            <Text style={[staticStyles.scanPrimaryBtnTxt, { color: T.pillActiveFg }]}>
                                                {(!form.touched && frontDoc.ocr_status === 'pending') ? 'Done' : 'Save Card'}
                                            </Text>
                                        )}
                                </TouchableOpacity>
                            </>
                        )}
                    </ScrollView>
                )}
            </SafeAreaView>
            </SafeAreaProvider>
        </Modal>
    );
}

function CardFieldInput({
    label,
    value,
    onChangeText,
    T,
    styles,
    lowConfidence,
}: {
    label: string;
    value: string;
    onChangeText: (v: string) => void;
    T: Palette;
    styles: ReturnType<typeof makeStyles>;
    lowConfidence: boolean;
}) {
    return (
        <View style={staticStyles.cardFieldWrap}>
            <View style={staticStyles.cardFieldLabelRow}>
                <Text style={[staticStyles.cardFieldLabel, { color: T.textSec }]}>{label}</Text>
                {lowConfidence && <Icon name="error-outline" size={13} color={T.amber} />}
            </View>
            <TextInput
                style={[styles.renameInput, staticStyles.cardFieldInput, lowConfidence && { borderColor: T.amber }]}
                value={value}
                onChangeText={onChangeText}
                placeholderTextColor={T.placeholder}
                selectionColor={T.blue}
            />
        </View>
    );
}

// ── Sheet Row ─────────────────────────────────────────────
function SheetRow({
    icon,
    label,
    sub,
    T,
    onPress,
}: {
    icon: string;
    label: string;
    sub: string;
    T: Palette;
    onPress: () => void;
}) {
    return (
        <TouchableOpacity style={staticStyles.sheetRow} activeOpacity={0.65} onPress={onPress}>
            <Icon name={icon} size={22} color={T.icon} />
            <View style={staticStyles.sheetRowBody}>
                <Text style={[staticStyles.sheetRowLabel, { color: T.text }]}>{label}</Text>
                <Text style={[staticStyles.sheetRowSub, { color: T.textSec }]}>{sub}</Text>
            </View>
            <Icon name="chevron-right" size={18} color={T.textDim} />
        </TouchableOpacity>
    );
}

// ── Theme-dependent styles ─────────────────────────────────
function makeStyles(T: Palette) {
    return StyleSheet.create({
        root: { flex: 1, backgroundColor: T.bg },
        searchWrap: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: T.surface,
            borderRadius: 12,
            marginHorizontal: 16,
            marginBottom: 14,
            paddingHorizontal: 12,
            paddingVertical: 10,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: T.border,
        },
        pill: {
            borderRadius: 100,
            paddingHorizontal: 16,
            paddingVertical: 7,
            backgroundColor: T.pill,
            alignSelf: 'center',
        },
        uploadBanner: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            marginHorizontal: 16,
            marginBottom: 10,
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: 12,
            backgroundColor: T.surface,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: T.border,
        },
        card: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: T.card,
            borderRadius: 16,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: T.border,
            paddingHorizontal: 16,
            paddingVertical: 14,
            marginBottom: 8,
            gap: 14,
        },
        overlay: {
            flex: 1,
            backgroundColor: T.overlay,
            justifyContent: 'flex-end',
        },
        sheet: {
            backgroundColor: T.sheet,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingTop: 12,
            paddingBottom: 36,
            paddingHorizontal: 20,
        },
        cancelBtn: {
            alignItems: 'center',
            paddingVertical: 16,
            marginTop: 4,
        },
        catPickRow: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
            paddingVertical: 14,
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: T.border,
        },
        renameSheet: {
            backgroundColor: T.sheet,
            borderTopLeftRadius: 24,
            borderTopRightRadius: 24,
            paddingTop: 24,
            paddingBottom: 36,
            paddingHorizontal: 20,
        },
        renameInput: {
            backgroundColor: T.input,
            borderRadius: 12,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: T.inputBorder,
            color: T.text,
            fontSize: 16,
            paddingHorizontal: 14,
            paddingVertical: 12,
            marginBottom: 20,
        },
        renameCancel: {
            flex: 1,
            alignItems: 'center',
            paddingVertical: 14,
            borderRadius: 12,
            backgroundColor: T.surface,
        },
        renameSave: {
            flex: 1,
            alignItems: 'center',
            paddingVertical: 14,
            borderRadius: 12,
            backgroundColor: T.pillActive,
        },
    });
}

// ── Static styles ─────────────────────────────────────────
const staticStyles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingTop: 10,
        paddingBottom: 16,
    },
    backBtn:      { width: 36 },
    headerTitle:  { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700' },

    searchIcon:   { marginRight: 8 },
    searchInput:  { flex: 1, fontSize: 15, paddingVertical: 0 },

    pillRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
    pillTxt: { fontSize: 13, fontWeight: '600' },

    uploadTxt: { fontSize: 13 },

    listContent: { paddingHorizontal: 16 },

    fileIconWrap: {
        width: 48,
        height: 48,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    cardBody: { flex: 1 },
    docName:  { fontSize: 15, fontWeight: '600', marginBottom: 6 },
    docMeta:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
    docSize:  { fontSize: 12 },
    catTag: {
        borderRadius: 6,
        paddingHorizontal: 7,
        paddingVertical: 2,
    },
    catTagTxt: { fontSize: 11, fontWeight: '600' },
    catDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
    },

    menuCard: {
        position: 'absolute',
        right: 24,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        overflow: 'hidden',
        width: 160,
        shadowColor: '#000',
        shadowOpacity: 0.18,
        shadowRadius: 12,
        elevation: 8,
    },
    menuItem: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 13 },
    menuDiv:  { height: StyleSheet.hairlineWidth, marginHorizontal: 16 },
    menuTxt:  { fontSize: 15, fontWeight: '500' },

    sheetHandle: {
        width: 36,
        height: 4,
        borderRadius: 2,
        backgroundColor: 'rgba(128,128,128,0.35)',
        alignSelf: 'center',
        marginBottom: 20,
    },
    sheetTitle:    { fontSize: 17, fontWeight: '700', marginBottom: 18 },
    sheetRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        paddingVertical: 14,
    },
    sheetRowBody:  { flex: 1 },
    sheetRowLabel: { fontSize: 15, fontWeight: '600' },
    sheetRowSub:   { fontSize: 12, marginTop: 2 },

    cancelTxt:     { fontSize: 15, fontWeight: '600' },

    renameActions: { flexDirection: 'row', gap: 12 },
    renameSaveTxt: { fontSize: 15, fontWeight: '700' },

    emptyWrap: { flex: 1, alignItems: 'center', paddingTop: 80, gap: 12 },
    emptyTxt:  { fontSize: 16, fontWeight: '600' },
    emptySub:  { fontSize: 13, textAlign: 'center', lineHeight: 20 },

    fab: {
        position: 'absolute',
        right: 24,
        width: 56,
        height: 56,
        borderRadius: 28,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOpacity: 0.2,
        shadowRadius: 8,
        elevation: 6,
    },

    imageViewerBg: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.95)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    imageViewerClose: {
        position: 'absolute',
        right: 20,
        zIndex: 99,
    },
    imageViewerImg: {
        width: SCREEN_W,
        height: SCREEN_H * 0.7,
    },
    imageViewerName: {
        color: '#fff',
        fontSize: 15,
        fontWeight: '600',
        marginTop: 20,
        paddingHorizontal: 32,
        textAlign: 'center',
    },

    detailIconWrap: {
        width: 72,
        height: 72,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'center',
        marginBottom: 16,
    },
    detailName: {
        fontSize: 18,
        fontWeight: '700',
        textAlign: 'center',
        marginBottom: 10,
        paddingHorizontal: 16,
    },
    detailMeta: {
        fontSize: 13,
        textAlign: 'center',
        marginBottom: 12,
    },
    detailPreviewNote: {
        fontSize: 12,
        textAlign: 'center',
        marginBottom: 8,
    },

    cardSheet: { maxHeight: '85%' },
    cardStatusBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        marginBottom: 16,
    },
    cardStatusTxt: { fontSize: 13, fontWeight: '600' },
    cardFieldWrap: { marginBottom: 14 },
    cardFieldLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
    cardFieldLabel: { fontSize: 12, fontWeight: '600', textTransform: 'capitalize' },
    cardFieldInput: { marginBottom: 0 },
    cardholderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
    addCardholderBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
    addCardholderTxt: { fontSize: 13, fontWeight: '600' },

    // ── Card carousel ─────────────────────────────────────
    carouselSection: { marginBottom: 22 },
    carouselTitle: {
        fontSize: 12,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        marginBottom: 10,
        marginLeft: 2,
    },
    carouselRow: { paddingRight: CARD_TILE_GAP },

    // ── Card face (shared by tile + detail) ────────────────
    cardTile: {
        width: CARD_TILE_WIDTH,
        height: CARD_TILE_HEIGHT,
        borderRadius: 18,
        padding: 16,
        marginRight: CARD_TILE_GAP,
        justifyContent: 'space-between',
        shadowColor: '#000',
        shadowOpacity: 0.15,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
    },
    cardFace: {
        width: '100%',
        aspectRatio: 1.586,
        borderRadius: 20,
        padding: 20,
        marginBottom: 16,
        justifyContent: 'space-between',
    },
    cardFaceTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    cardFaceExp: { color: '#fff', fontSize: 12, fontWeight: '700', opacity: 0.85 },
    cardTileLabel: { color: '#fff', fontSize: 18, fontWeight: '700' },
    cardTileHolder: { color: '#fff', fontSize: 13, opacity: 0.85, marginTop: 2 },
    cardFaceLabel: { color: '#fff', fontSize: 20, fontWeight: '700' },
    cardFaceHolder: { color: '#fff', fontSize: 14, opacity: 0.85, marginTop: 2 },

    // ── Card detail (view mode) ────────────────────────────
    cardDetailHeaderRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 14, gap: 12 },
    detailListWrap: { marginBottom: 20 },
    detailRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        gap: 16,
        paddingVertical: 10,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: 'rgba(128,128,128,0.15)',
    },
    detailRowLabel: { fontSize: 13, textTransform: 'capitalize', flexShrink: 0 },
    detailRowValue: { fontSize: 14, fontWeight: '600', textAlign: 'right', flexShrink: 1 },
    cardImagesTitle: {
        fontSize: 12,
        fontWeight: '700',
        textTransform: 'uppercase',
        letterSpacing: 0.5,
        marginBottom: 10,
    },
    cardImagesRow: { flexDirection: 'row', gap: 12, marginBottom: 20 },
    cardImageThumbWrap: { flex: 1 },
    cardImageThumb: {
        width: '100%',
        aspectRatio: 1.586,
        borderRadius: 12,
    },
    cardImageThumbLabel: { fontSize: 12, fontWeight: '600', textAlign: 'center', marginTop: 6 },
    cardImageThumbLoading: { alignItems: 'center', justifyContent: 'center' },

    // ── Guided card scan flow ───────────────────────────────
    scanFlowRoot: { flex: 1 },
    scanFlowHeader: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingTop: 16, paddingBottom: 4 },
    scanFlowCloseBtn: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(128,128,128,0.14)',
    },
    scanTypeContent: { paddingHorizontal: 24, paddingTop: 12, paddingBottom: 40 },
    scanTypeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 24 },
    scanTypeTile: {
        width: '47%',
        borderRadius: 16,
        borderWidth: StyleSheet.hairlineWidth,
        paddingVertical: 20,
        alignItems: 'center',
        gap: 10,
    },
    scanTypeIconWrap: {
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scanTypeLabel: { fontSize: 14, fontWeight: '600' },
    scanIntroWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
    scanCardOutline: {
        width: CARD_TILE_WIDTH,
        height: CARD_TILE_HEIGHT,
        borderRadius: 18,
        borderWidth: 2,
        borderStyle: 'dashed',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 28,
    },
    scanThumbPreview: {
        width: CARD_TILE_WIDTH,
        height: CARD_TILE_HEIGHT,
        borderRadius: 18,
        marginBottom: 28,
    },
    scanTitle: { fontSize: 20, fontWeight: '700', textAlign: 'center', marginBottom: 10 },
    scanSubtitle: { fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 28 },
    scanPrimaryBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        width: '100%',
        borderRadius: 14,
        paddingVertical: 16,
    },
    scanPrimaryBtnTxt: { fontSize: 16, fontWeight: '700' },
    scanSkipBtn: { paddingVertical: 16 },
    scanSkipTxt: { fontSize: 14, fontWeight: '600' },
    scanReviewContent: { paddingHorizontal: 24, paddingTop: 16, paddingBottom: 60 },
    scanReviewThumbRow: { flexDirection: 'row', gap: 12, marginBottom: 20 },
    scanReviewThumb: { flex: 1, aspectRatio: 1.586, borderRadius: 14 },
});
