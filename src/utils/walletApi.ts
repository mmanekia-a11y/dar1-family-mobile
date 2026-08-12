import { apiRequest, getIsOnline, getAccessToken, API_BASE_URL } from './apiClient';
import { logger } from './logger';

// ── Types ─────────────────────────────────────────────────

export type WalletCardType = 'dental' | 'vision' | 'medical' | 'prescription' | 'state_id' | 'dr_license' | 'business_card';

export type WalletOcrStatus = 'pending' | 'parsed' | 'needs_review' | 'skipped';

export type WalletOcrSource = 'mobile' | 'backend' | 'backend_vision' | 'user' | null;

export interface WalletAppointmentField {
    date: string | null;           // "2026-08-20"
    time: string | null;           // "14:30"
    all_day: boolean;
    datetime_local: string | null; // "2026-08-20T14:30:00"
    timezone: string | null;
    raw_note: string | null;
    confidence: 'parsed' | 'needs_review' | string | null;
}

export interface WalletCardFields {
    name?: string | null;
    /** Business-card scans (e.g. a doctor's appointment card): parsed appointment, if any. */
    appointment?: WalletAppointmentField | null;
    /** Back-link once a calendar event has been created from this card. */
    calendar_event_id?: string | null;
    /** Source of truth for names on the card — a family plan can list several. */
    cardholders?: string[] | null;
    /** Back-compat: mirrors cardholders[0]. Kept in sync by the app on save. */
    cardholder_name?: string | null;
    cardholder_nickname?: string | null;
    id_type?: string | null;
    id_value?: string | null;
    group_number?: string | null;
    effective_date?: string | null;
    expiration_date?: string | null;
    provider_name?: string | null;
    provider_id?: string | null;
    misc?: Record<string, string | null> | null;
    field_confidence?: Record<string, number> | null;
    /** Dot/index paths ("cardholders[0]", "id_value", "misc.rx_bin") the backend couldn't verify against the OCR text. */
    unverified_fields?: string[] | null;
    raw_fields?: Record<string, unknown> | null;
}

export interface WalletDocument {
    id: string;
    user_id: string;
    group_id: string | null;
    title: string;
    tags: string[];
    notes: string | null;
    card_type: WalletCardType | null;
    expiration_date: string | null;
    card_fields: WalletCardFields | null;
    ocr_status: WalletOcrStatus | null;
    ocr_source: WalletOcrSource;
    has_file: boolean;
    file_name: string | null;
    file_size_bytes: number | null;
    mime_type: string | null;
    ocr_text: string | null;
    created_at: string;
    updated_at: string;
}

// ── Tag ↔ Category helpers ─────────────────────────────────

export function tagToCategory(tag: string): 'Medical' | 'ID & Insurance' | 'Legal' | 'Other' {
    switch (tag) {
        case 'medical':      return 'Medical';
        case 'id_insurance': return 'ID & Insurance';
        case 'legal':        return 'Legal';
        default:             return 'Other';
    }
}

export function categoryToTag(cat: 'Medical' | 'ID & Insurance' | 'Legal' | 'Other'): string {
    switch (cat) {
        case 'Medical':        return 'medical';
        case 'ID & Insurance': return 'id_insurance';
        case 'Legal':          return 'legal';
        default:               return 'other';
    }
}

export function mimeToFileType(mime: string): 'pdf' | 'image' | 'doc' | 'other' {
    if (mime.startsWith('image/'))  return 'image';
    if (mime === 'application/pdf') return 'pdf';
    if (mime.includes('word') || mime === 'text/plain') return 'doc';
    return 'other';
}

export const CARD_TYPE_LABELS: Record<WalletCardType, string> = {
    dental:        'Dental',
    vision:        'Vision',
    medical:       'Medical',
    prescription:  'Prescription',
    state_id:      'State ID',
    dr_license:    "Driver's License",
    business_card: 'Business Card',
};

export const CARD_TYPE_ICONS: Record<WalletCardType, string> = {
    dental:        'healing',
    vision:        'visibility',
    medical:       'local-hospital',
    prescription:  'medication',
    state_id:      'badge',
    dr_license:    'directions-car',
    business_card: 'badge',
};

// ── Front/back linking ───────────────────────────────────
// A scanned card is two WalletDocument rows: the front (primary — holds
// card_fields/OCR) and, if captured, a back photo. The backend stores one
// file per document, so the back photo is linked via a `notes` convention
// rather than a second file slot on the same row.

export const BACK_OF_NOTE_PREFIX = 'mantle:back_of:';

export function makeBackOfNote(frontId: string): string {
    return `${BACK_OF_NOTE_PREFIX}${frontId}`;
}

export function parseBackOfId(notes: string | null | undefined): string | null {
    if (!notes || !notes.startsWith(BACK_OF_NOTE_PREFIX)) return null;
    return notes.slice(BACK_OF_NOTE_PREFIX.length);
}

// ── File URL ──────────────────────────────────────────────

/** Fetches the file from the wallet endpoint and returns a base64 data URI. */
export async function getWalletFileUrl(id: string): Promise<string> {
    const token = await getAccessToken();
    const url = `${API_BASE_URL}/wallet/${id}/file`;
    try {
        const response = await fetch(url, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!response.ok) {
            const text = await response.text();
            logger.warn(`[walletApi] getWalletFileUrl failed [${response.status}] ${url}:`, text);
            return '';
        }
        const blob = await response.blob();
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    } catch (e) {
        logger.error(`[walletApi] getWalletFileUrl fetch error ${url}:`, e);
        return '';
    }
}

// ── CRUD ──────────────────────────────────────────────────

export async function fetchWalletDocs(): Promise<WalletDocument[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<WalletDocument[]>('/wallet');
        console.log('[walletApi] fetchWalletDocs success:', res?.success, '| error:', res?.error ?? 'none');
        console.log('[walletApi] fetchWalletDocs raw response:', JSON.stringify(res, null, 2));
        const data = (res as any)?.data ?? res;
        return Array.isArray(data) ? data : [];
    } catch (e) {
        logger.warn('Failed to fetch wallet docs:', e);
        return [];
    }
}

export async function fetchWalletDoc(id: string): Promise<WalletDocument | null> {
    try {
        const res = await apiRequest<WalletDocument>(`/wallet/${id}`);
        const data = (res as any)?.data ?? res;
        return (data && data.id) ? (data as WalletDocument) : null;
    } catch (e) {
        logger.warn(`Failed to fetch wallet doc ${id}:`, e);
        return null;
    }
}

export interface UploadWalletDocParams {
    title: string;
    tags: string[];
    notes?: string;
    cardType?: WalletCardType;
    cardFields?: WalletCardFields;
    expirationDate?: string;
    ocrText?: string;
    fileUri?: string;
    filename?: string;
    contentType?: string;
}

export async function uploadWalletDoc(params: UploadWalletDocParams): Promise<WalletDocument | null> {
    if (!getIsOnline()) {
        logger.warn('Cannot upload wallet doc while offline');
        return null;
    }
    try {
        const formData = new FormData();
        formData.append('title', params.title);
        formData.append('tags', JSON.stringify(params.tags));
        if (params.notes !== undefined) formData.append('notes', params.notes);
        if (params.cardType !== undefined) formData.append('card_type', params.cardType);
        if (params.cardFields !== undefined) formData.append('card_fields', JSON.stringify(params.cardFields));
        if (params.expirationDate !== undefined) formData.append('expiration_date', params.expirationDate);
        if (params.ocrText !== undefined) formData.append('ocr_text', params.ocrText);
        if (params.fileUri) {
            formData.append('file', { uri: params.fileUri, name: params.filename, type: params.contentType } as any);
        }

        console.log('[walletApi] uploadWalletDoc → POST /wallet payload:', JSON.stringify({
            title: params.title,
            tags: params.tags,
            notes: params.notes,
            card_type: params.cardType,
            card_fields: params.cardFields,
            expiration_date: params.expirationDate,
            ocr_text: params.ocrText,
            file: params.fileUri ? { name: params.filename, type: params.contentType } : undefined,
        }, null, 2));

        const token = await getAccessToken();
        const response = await fetch(`${API_BASE_URL}/wallet`, {
            method: 'POST',
            body: formData,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

        if (!response.ok) throw new Error(`Upload failed (${response.status})`);
        const data = await response.json();
        return (data?.data ?? data) as WalletDocument;
    } catch (e) {
        logger.error('Wallet upload failed:', e);
        return null;
    }
}

export interface UpdateWalletDocParams {
    title?: string;
    tags?: string[];
    notes?: string;
    cardType?: WalletCardType;
    cardFields?: WalletCardFields;
    expirationDate?: string;
    fileUri?: string;
    filename?: string;
    contentType?: string;
}

export async function updateWalletDoc(
    id: string,
    patch: UpdateWalletDocParams,
): Promise<WalletDocument | null> {
    try {
        const formData = new FormData();
        if (patch.title !== undefined) formData.append('title', patch.title);
        if (patch.tags !== undefined) formData.append('tags', JSON.stringify(patch.tags));
        if (patch.notes !== undefined) formData.append('notes', patch.notes);
        if (patch.cardType !== undefined) formData.append('card_type', patch.cardType);
        if (patch.cardFields !== undefined) formData.append('card_fields', JSON.stringify(patch.cardFields));
        if (patch.expirationDate !== undefined) formData.append('expiration_date', patch.expirationDate);
        if (patch.fileUri) {
            formData.append('file', { uri: patch.fileUri, name: patch.filename, type: patch.contentType } as any);
        }

        console.log(`[walletApi] updateWalletDoc → PATCH /wallet/${id} payload:`, JSON.stringify({
            title: patch.title,
            tags: patch.tags,
            notes: patch.notes,
            card_type: patch.cardType,
            card_fields: patch.cardFields,
            expiration_date: patch.expirationDate,
            file: patch.fileUri ? { name: patch.filename, type: patch.contentType } : undefined,
        }, null, 2));

        const token = await getAccessToken();
        const response = await fetch(`${API_BASE_URL}/wallet/${id}`, {
            method: 'PATCH',
            body: formData,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

        if (!response.ok) throw new Error(`Update failed (${response.status})`);
        const data = await response.json();
        return (data?.data ?? data) as WalletDocument;
    } catch (e) {
        logger.error('Failed to update wallet doc:', e);
        return null;
    }
}

export async function deleteWalletDoc(id: string): Promise<boolean> {
    try {
        await apiRequest(`/wallet/${id}`, { method: 'DELETE' });
        return true;
    } catch (e) {
        logger.error('Failed to delete wallet doc:', e);
        return false;
    }
}

export async function fetchMemberWalletDocs(memberId: string): Promise<WalletDocument[]> {
    if (!getIsOnline()) return [];
    try {
        const res = await apiRequest<WalletDocument[]>(`/wallet?member_id=${encodeURIComponent(memberId)}`);
        console.log('[walletApi] fetchMemberWalletDocs member:', memberId, '| success:', res?.success, '| error:', res?.error ?? 'none');
        const data = (res as any)?.data ?? res;
        return Array.isArray(data) ? data : [];
    } catch (e) {
        logger.warn(`Failed to fetch wallet docs for member ${memberId}:`, e);
        return [];
    }
}

export async function fetchAllMembersWalletDocs(
    memberIds: string[],
): Promise<Record<string, WalletDocument[]>> {
    const results = await Promise.all(
        memberIds.map(async (id) => [id, await fetchMemberWalletDocs(id)] as const),
    );
    return Object.fromEntries(results);
}

// ── OCR polling ───────────────────────────────────────────

/**
 * Polls GET /wallet/{id} until ocr_status leaves "pending" (or attempts run out).
 * Backend parses card_fields in the background after upload; the UI needs this
 * to pick up the parsed/needs_review result without the user manually refreshing.
 */
export async function pollWalletDocUntilParsed(
    id: string,
    { intervalMs = 2000, maxAttempts = 15 }: { intervalMs?: number; maxAttempts?: number } = {},
): Promise<WalletDocument | null> {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        await new Promise<void>(resolve => setTimeout(resolve, intervalMs));
        const doc = await fetchWalletDoc(id);
        if (!doc) return null;
        if (doc.ocr_status !== 'pending') return doc;
    }
    return fetchWalletDoc(id);
}
