/**
 * BackgroundListener — Panic Phrase Detection
 *
 * Provides a persistent background speech recognition service that listens
 * for configurable distress keywords (e.g. "Code Blue", "Help me").
 *
 * When a match is detected:
 *   1. Vibrate alert
 *   2. Send panic phrase event to backend (triggers escalation engine)
 *   3. Start audio recording for evidence
 *   4. Share GPS location
 *
 * Usage:
 *   import { BackgroundListener } from './BackgroundListener';
 *   const listener = new BackgroundListener(apiClient);
 *   listener.start();
 *   listener.stop();
 */

import { Vibration, Platform } from 'react-native';
import Voice, {
    SpeechResultsEvent,
    SpeechErrorEvent,
} from '@react-native-voice/voice';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getTopScoreEvent, type ScoreEvent } from './safeScoreEngine';
// import Geolocation from '@react-native-community/geolocation';

// ── Constants ───────────────────────────────────────────

const STORAGE_KEY = '@mantle/panic_phrases';

const DEFAULT_PANIC_PHRASES = [
    'code blue',
    'mantle call 911',
];

// ── Types ───────────────────────────────────────────────

export interface PanicDetectionResult {
    detectedPhrase: string;
    matchedKeyword: string;
    timestamp: string;
    confidence: number;
}

export type PanicCallback = (result: PanicDetectionResult) => void;
export type StatusCallback = (status: 'listening' | 'stopped' | 'error' | 'restarting') => void;
export type TranscriptCallback = (text: string) => void;
export type ScoreChangeCallback = (event: ScoreEvent) => void;

// ── Background Listener Class ───────────────────────────

// Once a panic phrase fires, suppress further triggers for this long
const PANIC_COOLDOWN_MS = 60_000;

export class BackgroundListener {
    private isListening = false;
    private suspended = false;
    private panicPhrases: string[] = DEFAULT_PANIC_PHRASES;
    private onPanicDetected: PanicCallback | null = null;
    private onStatusChange: StatusCallback | null = null;
    private onTranscript: TranscriptCallback | null = null;
    private onScoreChange: ScoreChangeCallback | null = null;
    private restartTimer: ReturnType<typeof setTimeout> | null = null;
    private consecutiveErrors = 0;
    private maxConsecutiveErrors = 5;
    private lastPanicAt = 0;
    // Per-phrase cooldown: prevents the same keyword from firing the score
    // callback multiple times from partial/final result events in one utterance.
    private lastScoreFireAt: Map<string, number> = new Map();
    private readonly SCORE_COOLDOWN_MS = 10_000;

    constructor() {
        this.setupVoiceHandlers();
    }

    // ── Public API ──────────────────────────────────────

    /**
     * Start listening for panic phrases in the background.
     */
    async start(
        onPanicDetected: PanicCallback,
        onStatusChange?: StatusCallback,
        onTranscript?: TranscriptCallback,
        onScoreChange?: ScoreChangeCallback,
    ): Promise<void> {
        this.onPanicDetected = onPanicDetected;
        this.onStatusChange = onStatusChange || null;
        this.onTranscript = onTranscript || null;
        this.onScoreChange = onScoreChange || null;

        await this.loadPhrases();
        await this.startListening();
    }

    /**
     * Stop the background listener.
     */
    async stop(): Promise<void> {
        this.isListening = false;
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        try {
            await Voice.stop();
            await Voice.destroy();
        } catch (e) {
            // Ignore errors during cleanup
        }
        this.onStatusChange?.('stopped');
    }

    /**
     * Temporarily release the microphone (e.g. while the audio recorder is active).
     * The listener will resume automatically when resume() is called.
     */
    async suspend(): Promise<void> {
        if (this.suspended) return;
        this.suspended = true;
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        try {
            await Voice.stop();
            await Voice.destroy();
        } catch { /* ignore */ }
    }

    /**
     * Resume listening after a suspend(). No-op if not suspended.
     */
    async resume(): Promise<void> {
        if (!this.suspended) return;
        this.suspended = false;
        if (this.isListening) {
            await this.startListening();
        }
    }

    /**
     * Check if the listener is currently active.
     */
    getIsListening(): boolean {
        return this.isListening;
    }

    /**
     * Get the current list of panic phrases.
     */
    getPhrases(): string[] {
        return [...this.panicPhrases];
    }

    /**
     * Update the panic phrases list.
     */
    async updatePhrases(phrases: string[]): Promise<void> {
        this.panicPhrases = phrases.map((p) => p.toLowerCase().trim());
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.panicPhrases));
    }

    /**
     * Add a single panic phrase.
     */
    async addPhrase(phrase: string): Promise<void> {
        const normalized = phrase.toLowerCase().trim();
        if (!this.panicPhrases.includes(normalized)) {
            this.panicPhrases.push(normalized);
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.panicPhrases));
        }
    }

    /**
     * Remove a single panic phrase.
     */
    async removePhrase(phrase: string): Promise<void> {
        const normalized = phrase.toLowerCase().trim();
        this.panicPhrases = this.panicPhrases.filter((p) => p !== normalized);
        await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(this.panicPhrases));
    }

    // ── Private Methods ─────────────────────────────────

    private async loadPhrases(): Promise<void> {
        try {
            const stored = await AsyncStorage.getItem(STORAGE_KEY);
            if (stored) {
                this.panicPhrases = JSON.parse(stored);
            }
        } catch {
            // Use defaults
        }
    }

    private setupVoiceHandlers(): void {
        Voice.onSpeechStart = () => { };
        Voice.onSpeechVolumeChanged = () => { };
        Voice.onSpeechResults = this.handleSpeechResults.bind(this);
        Voice.onSpeechPartialResults = this.handlePartialResults.bind(this);
        Voice.onSpeechError = this.handleSpeechError.bind(this);
        Voice.onSpeechEnd = this.handleSpeechEnd.bind(this);
    }

    private async startListening(): Promise<void> {
        try {
            this.isListening = true;
            this.consecutiveErrors = 0; // reset on every successful start
            this.onStatusChange?.('listening');
            await Voice.start('en-US');
        } catch (error) {
            console.warn('[BackgroundListener] Failed to start:', error);
            this.scheduleRestart(true);
        }
    }

    /**
     * Restart the listener.
     * - Natural speech end (isError=false): restart immediately, no error count.
     * - Actual error (isError=true): increment counter and apply exponential backoff.
     *   After maxConsecutiveErrors real errors in a row, stop permanently.
     * A successful restart resets the consecutive error counter.
     */
    private scheduleRestart(isError = false): void {
        if (!this.isListening || this.suspended) return;

        if (isError) {
            this.consecutiveErrors++;
            if (this.consecutiveErrors >= this.maxConsecutiveErrors) {
                console.error('[BackgroundListener] Too many consecutive errors, stopping.');
                this.isListening = false;
                this.onStatusChange?.('error');
                return;
            }
        }

        const delay = isError
            ? Math.min(1000 * Math.pow(2, this.consecutiveErrors), 10000)
            : 300; // brief pause between utterances on natural end

        if (isError) this.onStatusChange?.('restarting');

        if (this.restartTimer) clearTimeout(this.restartTimer);
        this.restartTimer = setTimeout(async () => {
            if (this.isListening) {
                try { await Voice.destroy(); } catch { /* ignore */ }
                await this.startListening();
            }
        }, delay);
    }

    // ── Voice Event Handlers ────────────────────────────

    private handleSpeechResults(event: SpeechResultsEvent): void {
        const results = event.value || [];
        if (results.length > 0 && results[0].trim()) {
            const topResult = results[0];
            this.onTranscript?.(topResult);

            const scoreEvent = getTopScoreEvent(topResult);
            if (scoreEvent) {
                const now = Date.now();
                const lastFired = this.lastScoreFireAt.get(scoreEvent.matchedPhrase) ?? 0;
                if (now - lastFired >= this.SCORE_COOLDOWN_MS) {
                    this.lastScoreFireAt.set(scoreEvent.matchedPhrase, now);
                    this.onScoreChange?.(scoreEvent);
                }
            }
        }
        for (const text of results) {
            this.checkForPanicPhrase(text);
        }
    }

    private handlePartialResults(event: SpeechResultsEvent): void {
        const results = event.value || [];
        for (const text of results) {
            this.checkForPanicPhrase(text);
        }
    }

    private handleSpeechError(event: SpeechErrorEvent): void {
        console.warn('[BackgroundListener] Speech error:', event.error);
        if (this.isListening) {
            this.scheduleRestart(true); // real error — counts toward limit
        }
    }

    private handleSpeechEnd(): void {
        // Natural end of an utterance — restart immediately, don't count as error
        if (this.isListening) {
            this.scheduleRestart(false);
        }
    }

    /**
     * Check if the recognized text contains any panic phrase.
     * Uses fuzzy matching (substring check) for robustness.
     */
    private checkForPanicPhrase(text: string): void {
        const normalizedText = text.toLowerCase().trim();

        // Check for stop phrase
        if (normalizedText.includes('stop mantle background listener')) {
            console.log('[BackgroundListener] Stop phrase detected. Stopping listener.');
            this.stop();
            return;
        }

        for (const phrase of this.panicPhrases) {
            if (normalizedText.includes(phrase)) {
                // Cooldown: ignore if a panic was already triggered recently
                const now = Date.now();
                if (now - this.lastPanicAt < PANIC_COOLDOWN_MS) {
                    console.log(`[BackgroundListener] Panic suppressed (cooldown active, ${Math.round((PANIC_COOLDOWN_MS - (now - this.lastPanicAt)) / 1000)}s remaining)`);
                    return;
                }
                this.lastPanicAt = now;

                Vibration.vibrate([0, 200, 100, 200, 100, 200]);

                const result: PanicDetectionResult = {
                    detectedPhrase: text,
                    matchedKeyword: phrase,
                    timestamp: new Date().toISOString(),
                    confidence: 1.0,
                };

                this.onPanicDetected?.(result);
                return;
            }
        }
    }
}

// ── Singleton Instance ──────────────────────────────────

let instance: BackgroundListener | null = null;

export function getBackgroundListener(): BackgroundListener {
    if (!instance) {
       instance = new BackgroundListener();
    }
    // Return a dummy instance that does nothing to prevent crashes in screens
    // return (instance || {
    //     start: () => Promise.resolve(),
    //     stop: () => Promise.resolve(),
    //     getIsListening: () => false,
    //     getPhrases: () => [],
    //     updatePhrases: () => Promise.resolve(),
    //     addPhrase: () => Promise.resolve(),
    //     removePhrase: () => Promise.resolve(),
    // }) as any;
    return instance;

}
