/**
 * ChunkedAudioRecorder
 *
 * Records audio in fixed-duration chunks and uploads each chunk to
 * POST /monitoring/sessions/{id}/audio as soon as it's ready.
 *
 * Flow per chunk:
 *   1. Start recording to a temp file
 *   2. After CHUNK_DURATION_S seconds, stop recording
 *   3. Upload the file to the backend
 *   4. Repeat from step 1 while active
 *
 * react-native-audio-recorder-player returns the recorded file URI from
 * stopRecorder(), so no file-system library is needed.
 */

import audioRecorderPlayer from 'react-native-audio-recorder-player';
import { Platform, Alert, NativeModules } from 'react-native';

const { AudioSessionModule } = NativeModules;
import RNFS from 'react-native-fs';
import { getAccessToken, getIsOnline } from './apiClient';
import { logger } from './logger';
import { getBackgroundListener } from './BackgroundListener';

const CHUNK_DURATION_S = 30;
import { API_BASE_URL as API_BASE } from './apiClient';

export interface AudioRecordingResult {
    audioUrl: string;
    duration: number;
}

class ChunkedAudioRecorder {
    private recorder = audioRecorderPlayer;
    private active = false;
    private chunkIndex = 0;
    private sessionId: string | null = null;
    private onChunkUploaded: ((index: number) => void) | null = null;
    private chunkTimer: ReturnType<typeof setTimeout> | null = null;

    // ── Public API ──────────────────────────────────────

    isRecording(): boolean {
        return this.active;
    }

    /**
     * Start recording in 5-second chunks, uploading each to the backend.
     * Safe to call multiple times — no-ops if already recording.
     */
    async startChunkedRecording(
        sessionId: string,
        onChunkUploaded?: (chunkIndex: number) => void,
    ): Promise<void> {
        if (this.active) return;
        this.active = true;
        this.sessionId = sessionId;
        this.chunkIndex = 0;
        this.onChunkUploaded = onChunkUploaded ?? null;
        logger.info('[Audio] Chunked recording started for session:', sessionId);
        this.recordNextChunk();
    }

    /**
     * Stop recording. The current in-progress chunk is uploaded before the loop exits.
     */
    async stopChunkedRecording(): Promise<void> {
        if (!this.active) return;
        this.active = false;
        if (this.chunkTimer) {
            clearTimeout(this.chunkTimer);
            this.chunkTimer = null;
        }
        try {
            await this.recorder.stopRecorder();
        } catch { /* already stopped */ }
        logger.info('[Audio] Chunked recording stopped');
    }

    // ── Single-shot recording (manual voice notes) ──────

    /**
     * Start a single recording for a manual voice note.
     * Cannot be used while chunked recording is active.
     */
    async startRecording(): Promise<void> {
        if (this.active) {
            throw new Error('Cannot start a manual recording while session recording is active.');
        }
        if (Platform.OS === 'ios') {
            await AudioSessionModule?.enableMixWithOthers();
        }
        const dir = Platform.OS === 'ios' ? RNFS.DocumentDirectoryPath : RNFS.CachesDirectoryPath;
        await this.recorder.startRecorder(`${dir}/mantle_note_${Date.now()}.m4a`);
    }

    async stopRecording(): Promise<AudioRecordingResult> {
        const fileUri = await this.recorder.stopRecorder();
        if (Platform.OS === 'ios') {
            await AudioSessionModule?.resetAudioSession();
        }
        return { audioUrl: fileUri ?? '', duration: 0 };
    }

    // ── Playback ────────────────────────────────────────

    private playbackFinishedCallback: (() => void) | null = null;

    /**
     * Play a local or remote audio file.
     * Stops and restarts the Voice session around playback so the audio
     * session is free on iOS (Voice and the player conflict otherwise).
     * @param url  file:// URI or bare path
     * @param onFinished  called when playback ends naturally
     */
    async startPlayback(url: string, onFinished?: () => void): Promise<void> {
        this.playbackFinishedCallback = onFinished ?? null;
        // iOS: ensure the AVAudioSession is in a mode that allows audio output.
        // After Voice recognition stops, the category is left as .record which
        // blocks AVAudioPlayer. enableMixWithOthers sets .playAndRecord + mixing,
        // which allows both output and future microphone use.
        if (Platform.OS === 'ios') {
            await AudioSessionModule?.enableMixWithOthers();
        }
        // Normalize to file:// so startPlayer works on both iOS and Android
        const normalizedUrl = url.startsWith('file://') || url.startsWith('http')
            ? url
            : `file://${url}`;
        this.recorder.addPlaybackEndListener((e) => {
            this.recorder.stopPlayer().catch(() => {});
            this.recorder.removePlaybackEndListener();
            if (Platform.OS === 'ios') {
                AudioSessionModule?.resetAudioSession();
            }
            const cb = this.playbackFinishedCallback;
            this.playbackFinishedCallback = null;
            cb?.();
        });
        await this.recorder.startPlayer(normalizedUrl);
    }

    async stopPlayback(): Promise<void> {
        this.recorder.removePlaybackEndListener();
        this.playbackFinishedCallback = null;
        await this.recorder.stopPlayer().catch(() => {});
        if (Platform.OS === 'ios') {
            await AudioSessionModule?.resetAudioSession();
        }
    }


    // ── Private ─────────────────────────────────────────

    private chunkFileName(index: number): string {
        const dir = Platform.OS === 'ios' ? RNFS.DocumentDirectoryPath : RNFS.CachesDirectoryPath;
        return `${dir}/mantle_chunk_${index}.m4a`;
    }

    private async recordNextChunk(): Promise<void> {
        if (!this.active) return;

        const index = this.chunkIndex++;
        const fileName = this.chunkFileName(index);
        const recordedAt = new Date().toISOString();

        // iOS: configure AVAudioSession to allow mic sharing with the voice recognizer.
        // Android: suspend the voice listener to release the mic exclusively.
        const listener = getBackgroundListener();
        if (Platform.OS === 'ios') {
            await AudioSessionModule?.enableMixWithOthers();
        } else {
            await listener.suspend();
        }

        try {
            await this.recorder.startRecorder(fileName);
        } catch (e) {
            logger.warn('[Audio] Failed to start chunk', index, e);
            if (Platform.OS === 'ios') {
                await AudioSessionModule?.resetAudioSession();
            } else {
                await listener.resume();
            }
            if (this.active) {
                this.chunkTimer = setTimeout(() => this.recordNextChunk(), 1000);
            }
            return;
        }

        this.chunkTimer = setTimeout(async () => {
            if (!this.active) {
                if (Platform.OS === 'ios') {
                    await AudioSessionModule?.resetAudioSession();
                } else {
                    await listener.resume();
                }
                return;
            }

            let fileUri: string | undefined;
            try {
                fileUri = await this.recorder.stopRecorder();
            } catch (e) {
                logger.warn('[Audio] Failed to stop chunk', index, e);
            }

            if (Platform.OS === 'ios') {
                await AudioSessionModule?.resetAudioSession();
            } else {
                await listener.resume();
            }

            if (fileUri) {
                this.uploadChunk(fileUri, index, recordedAt).catch(e =>
                    logger.warn('[Audio] Chunk upload error', index, e)
                );
            }

            this.recordNextChunk();
        }, CHUNK_DURATION_S * 1000);
    }

    private async uploadChunk(
        fileUri: string,
        chunkIndex: number,
        recordedAt: string,
    ): Promise<void> {
        if (!this.sessionId || !getIsOnline()) return;

        const token = await getAccessToken();
        const formData = new FormData();

        // Ensure file:// prefix on all platforms
        const uri = !fileUri.startsWith('file://') ? `file://${fileUri}` : fileUri;

        formData.append('file', {
            uri,
            name: `chunk_${chunkIndex}.m4a`,
            type: 'audio/m4a',
        } as any);
        formData.append('chunk_index', String(chunkIndex));
        // Omit chunk_total to use backend default (1), or set it to 1
        formData.append('chunk_total', '1'); // default 1
        formData.append('recorded_at', recordedAt);
        formData.append('duration_s', String(CHUNK_DURATION_S));

        const res = await fetch(
            `${API_BASE}/monitoring/sessions/${this.sessionId}/audio`,
            {
                method: 'POST',
                body: formData,
                headers: token ? { Authorization: `Bearer ${token}` } : {},
            }
        );

        if (!res.ok) {
            const errText = await res.text();
            logger.warn('[Audio] Chunk upload failed with status', res.status, errText);
            // Stop recording if the backend rejects the session
            if (errText.includes('not active') || res.status === 404) {
                logger.info('[Audio] Session no longer active, stopping recording.');
                Alert.alert('Session Inactive', 'The monitoring session was ended or rejected by the server.');
                this.stopChunkedRecording();
            }
        } else {
            logger.info('[Audio] Chunk uploaded:', chunkIndex);
            this.onChunkUploaded?.(chunkIndex);
        }

        // Delete the local file regardless of upload outcome to avoid accumulation
        try {
            const localPath = fileUri.startsWith('file://') ? fileUri.slice(7) : fileUri;
            if (await RNFS.exists(localPath)) {
                await RNFS.unlink(localPath);
            }
            logger.info('[Audio] Deleted chunk file:', chunkIndex);
        } catch (e) {
            logger.warn('[Audio] Failed to delete chunk file', chunkIndex, e);
        }
    }
}

// ── Singleton ───────────────────────────────────────────

export const audioRecorder = new ChunkedAudioRecorder();
