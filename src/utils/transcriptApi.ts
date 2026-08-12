/**
 * Transcript session API
 *
 * Implements the audio transcript lifecycle:
 *   start session → send chunks → finalize → committed audio_transcript message
 *
 * Audio clips are optional per spec; only text chunks are required.
 */

import { apiRequest } from './apiClient';
import { logger } from './logger';

// Per-session cursor: tracks how many words have been committed and a short
// sample of the first words (used to detect a full recognizer reset).
const sessionCursor = new Map<string, { wordCount: number; sample: string[] }>();

/**
 * Extracts only the new words from a cumulative recognizer string.
 *
 * The recognizer accumulates text across the whole session. Individual words
 * drift slightly on each restart ("back" → "bag"), so text matching is fragile.
 * Word COUNT is stable though — if the recognizer is still accumulating, the
 * new text is always longer than what we committed, and the delta is simply
 * the words beyond our committed word count.
 *
 * Reset detection: if the new word count is shorter than what we committed, or
 * the first few words don't resemble our sample at all, the recognizer restarted
 * fresh — treat the entire new text as the delta and reset the cursor.
 */
function extractDelta(
    cursor: { wordCount: number; sample: string[] },
    newText: string,
): { delta: string; newWordCount: number; newSample: string[] } {
    const newWords = newText.trim().split(/\s+/).filter(Boolean);

    // Nothing committed yet — send everything.
    if (cursor.wordCount === 0) {
        return { delta: newWords.join(' '), newWordCount: newWords.length, newSample: newWords.slice(0, 6) };
    }

    // Recognizer reset: new text is shorter than what we already committed.
    if (newWords.length <= cursor.wordCount) {
        return { delta: newWords.join(' '), newWordCount: newWords.length, newSample: newWords.slice(0, 6) };
    }

    // Sanity check: at least half of the first few sample words should still match.
    // If not, the recognizer restarted with completely different content.
    const checkLen = Math.min(cursor.sample.length, 5);
    if (checkLen > 0) {
        let matches = 0;
        for (let i = 0; i < checkLen; i++) {
            if (newWords[i]?.toLowerCase() === cursor.sample[i]?.toLowerCase()) matches++;
        }
        if (matches / checkLen < 0.5) {
            return { delta: newWords.join(' '), newWordCount: newWords.length, newSample: newWords.slice(0, 6) };
        }
    }

    // Normal case: cursor.wordCount words already committed, take everything after.
    const delta = newWords.slice(cursor.wordCount).join(' ');
    return { delta, newWordCount: newWords.length, newSample: newWords.slice(0, 6) };
}

// ── 1. Start a session ──────────────────────────────────

export async function startTranscriptSession(incidentId: string): Promise<string> {
    try {
        logger.info(`[Transcript] Starting session for incident ${incidentId}`);
        const data = await apiRequest<{ session_id: string }>(
            `/incidents/${incidentId}/transcript/sessions`,
            { method: 'POST' },
        );
        const res = data as any;
        if (!res?.session_id) throw new Error('start session: missing session_id in response');
        sessionCursor.set(res.session_id, { wordCount: 0, sample: [] });
        logger.info(`[Transcript] Session started: ${res.session_id}`);
        return res.session_id;
    } catch (e) {
        logger.error('[transcriptApi] startTranscriptSession failed:', e);
        throw e;
    }
}

// ── 2. Send a text chunk ────────────────────────────────
// Same chunk_index replaces the previous entry — use to correct interim results.
// The recognizer gives cumulative output, so we extract only the new delta.
// If there is no new content, the call is skipped entirely.

export async function sendChunk(
    incidentId: string,
    sid: string,
    text: string,
    chunkIndex: number,
    offsetMs: number,
): Promise<void> {
    const cursor = sessionCursor.get(sid) ?? { wordCount: 0, sample: [] };
    const { delta, newWordCount, newSample } = extractDelta(cursor, text);

    if (!delta.trim()) {
        logger.info(`[Transcript] Chunk #${chunkIndex} skipped — no new content`);
        return;
    }

    try {
        logger.info(`[Transcript] Sending chunk #${chunkIndex} @ ${offsetMs}ms: "${delta}"`);
        await apiRequest(
            `/incidents/${incidentId}/transcript/sessions/${sid}/chunks`,
            {
                method: 'POST',
                body: { text: delta, chunk_index: chunkIndex, offset_ms: offsetMs },
            },
        );
        sessionCursor.set(sid, { wordCount: newWordCount, sample: newSample });
    } catch (e) {
        logger.error('[transcriptApi] sendChunk failed:', e);
        throw e;
    }
}

// ── 3. Send an audio clip (optional) ────────────────────
// Accepted MIME types: audio/webm, audio/mp4, audio/mpeg, audio/ogg,
//                      audio/wav, audio/flac, audio/x-m4a, audio/aac
// Maximum size: 25 MB per clip.

export async function sendAudioClip(
    incidentId: string,
    sid: string,
    chunkIndex: number,
    audioUri: string,
    mimeType: string,
    token: string,
): Promise<void> {
    try {
        const form = new FormData();
        form.append('chunk_index', String(chunkIndex));
        form.append('file', { uri: audioUri, type: mimeType, name: `chunk_${chunkIndex}` } as any);

        const res = await fetch(
            `${require('./apiClient').API_BASE_URL}/incidents/${incidentId}/transcript/sessions/${sid}/audio`,
            {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` },
                body: form,
            },
        );
        if (!res.ok) throw new Error(`audio upload failed: ${res.status}`);
    } catch (e) {
        logger.error('[transcriptApi] sendAudioClip failed:', e);
        throw e;
    }
}

// ── 4. Finalize ──────────────────────────────────────────
// Joins all chunks and writes one audio_transcript message to the incident thread.

export async function finalizeTranscriptSession(
    incidentId: string,
    sid: string,
): Promise<{ messageId: string; content: string }> {
    try {
        logger.info(`[Transcript] Finalizing session ${sid}`);
        const data = await apiRequest<any>(
            `/incidents/${incidentId}/transcript/sessions/${sid}/finalize`,
            { method: 'POST' },
        );
        const res = data as any;
        sessionCursor.delete(sid);
        logger.info(`[Transcript] Session finalized → message ${res?.message_id}, content: "${res?.content}"`);
        return { messageId: res?.message_id ?? '', content: res?.content ?? '' };
    } catch (e) {
        logger.error('[transcriptApi] finalizeTranscriptSession failed:', e);
        throw e;
    }
}
