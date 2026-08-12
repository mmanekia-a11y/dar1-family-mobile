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
import { analyzeTranscriptWithAI, analyzeTranscript, type ScoreEvent } from './safeScoreEngine';
import { safeVoiceStart, safeVoiceStop } from './voiceMutex';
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
    private panicPhrases: string[] = DEFAULT_PANIC_PHRASES;
    private onPanicDetected: PanicCallback | null = null;
    private onStatusChange: StatusCallback | null = null;
    private onTranscript: TranscriptCallback | null = null;
    private onScoreChange: ScoreChangeCallback | null = null;
    private restartTimer: ReturnType<typeof setTimeout> | null = null;
    private consecutiveErrors = 0;
    private maxConsecutiveErrors = 5;
    private lastPanicAt = 0;
    private isSuspended = false;
    // Per-phrase cooldown: prevents the same keyword from firing the score
    // callback multiple times from partial/final result events in one utterance.
    private lastScoreFireAt: Map<string, number> = new Map();
    private readonly SCORE_COOLDOWN_MS = 5_000;
    // Throttle AI calls: only call the API if no keyword matched and at least
    // this long has passed since the last AI call. Keyword hits use the local
    // table and never touch the API.
    private lastAICallAt = 0;
    private readonly AI_CALL_INTERVAL_MS = 15_000;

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

        // Re-register Voice handlers — TimelineScreen overwrites them with its own
        // handlers when it mounts. Re-registering here ensures this listener owns
        // the Voice callbacks whenever SafeMode is active.
        this.isSuspended = false;
        this.setupVoiceHandlers();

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
        // Release ownership of the Voice callbacks so the next owner (e.g.
        // TimelineScreen) gets a clean slate with no stale handlers pointing
        // back into ShiftMode state.
        // @ts-ignore — release ownership so the next screen gets a clean slate
        Voice.onSpeechResults = null;
        // @ts-ignore
        Voice.onSpeechPartialResults = null;
        // @ts-ignore
        Voice.onSpeechError = null;
        // @ts-ignore
        Voice.onSpeechEnd = null;
        try {
            await safeVoiceStop();
        } catch (e) {
            // Ignore errors during cleanup
        }
        this.onStatusChange?.('stopped');
    }

    /**
     * Temporarily stop the mic so another recorder can use it.
     * Does not change isListening — resume() will restart Voice.
     */
    async suspend(): Promise<void> {
        if (this.isSuspended) return;
        this.isSuspended = true;
        if (this.restartTimer) {
            clearTimeout(this.restartTimer);
            this.restartTimer = null;
        }
        try {
            await safeVoiceStop();
        } catch { /* ignore */ }
    }

    /**
     * Resume listening after a suspend(). No-op if not suspended or not active.
     */
    async resume(): Promise<void> {
        if (!this.isSuspended) return;
        this.isSuspended = false;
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
            // Re-register right before starting — Voice.destroy() (called by stop()
            // or scheduleRestart) may have nullified these properties, so we always
            // set them immediately before Voice.start() to guarantee they're in place.
            this.setupVoiceHandlers();
            await safeVoiceStart('en-US');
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
        if (!this.isListening || this.isSuspended) return;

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
                // safeVoiceStart already tears down any existing session while holding
                // the lock — calling safeVoiceStop first would release the lock early
                // and open a window for another screen to interleave.
                await this.startListening();
            }
        }, delay);
    }

    // ── Voice Event Handlers ────────────────────────────

    /**
     * Score a transcript. Uses local keyword table first (no network). Only
     * calls the AI API when no keyword matched AND the inter-call throttle
     * has elapsed AND the transcript is long enough to be meaningful.
     */
    private scoreTranscript(transcript: string): void {
        const keywordEvents = analyzeTranscript(transcript);

        if (keywordEvents.length > 0) {
            // Pick the highest-magnitude keyword match — no API call needed.
            const best = keywordEvents.reduce((a, b) =>
                Math.abs(b.delta) > Math.abs(a.delta) ? b : a
            );
            this.fireScoreEvent(best);
            return;
        }

        // No keyword match — consider AI, but only for substantive transcripts
        // and only if we haven't called recently.
        const wordCount = transcript.trim().split(/\s+/).length;
        const now = Date.now();
        if (wordCount < 4 || now - this.lastAICallAt < this.AI_CALL_INTERVAL_MS) {
            return;
        }

        this.lastAICallAt = now;
        analyzeTranscriptWithAI(transcript)
            .then((scoreEvent) => { if (scoreEvent) this.fireScoreEvent(scoreEvent); })
            .catch((e) => console.warn('[BackgroundListener] AI score analysis failed:', e));
    }

    private fireScoreEvent(scoreEvent: ScoreEvent): void {
        const now = Date.now();
        const lastFired = this.lastScoreFireAt.get(scoreEvent.matchedPhrase) ?? 0;
        if (now - lastFired >= this.SCORE_COOLDOWN_MS) {
            this.lastScoreFireAt.set(scoreEvent.matchedPhrase, now);
            this.onScoreChange?.(scoreEvent);
        }
    }

    private handleSpeechResults(event: SpeechResultsEvent): void {
        const results = event.value || [];
        if (results.length > 0 && results[0].trim()) {
            const topResult = results[0];
            this.onTranscript?.(topResult);

            this.scoreTranscript(topResult);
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
        console.log(`[BackgroundListener] Heard: "${text}"`);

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
