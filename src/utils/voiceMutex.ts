/**
 * voiceMutex — Serializes access to @react-native-voice/voice
 *
 * The Voice module is a singleton; only one native SFSpeechRecognizer session
 * can exist at a time on iOS. When multiple screens (BackgroundListener,
 * TimelineScreen, IdleScreen) compete for ownership, the async gap between
 * Voice.destroy() and Voice.start() causes a race condition that silently
 * kills speech recognition on the second screen.
 *
 * This mutex ensures every transition goes:  acquire → destroy → settle → start → release
 */

import Voice from '@react-native-voice/voice';

// ── Async Mutex ────────────────────────────────────────────

let _lock: Promise<void> = Promise.resolve();

/**
 * Acquire exclusive access to the Voice module.
 * Returns a release function that MUST be called when done.
 */
export function acquireVoiceLock(): Promise<() => void> {
    let release: () => void;
    const prev = _lock;
    _lock = new Promise<void>(resolve => {
        release = resolve;
    });
    return prev.then(() => release!);
}

// ── iOS audio session settle delay ─────────────────────────

const IOS_SETTLE_MS = 350;

const settle = () => new Promise<void>(r => setTimeout(r, IOS_SETTLE_MS));

// ── Convenience Helpers ────────────────────────────────────

/**
 * Safely tear down the current Voice session.
 * Acquires the lock, calls Voice.stop() + Voice.destroy(), waits for the iOS
 * audio session to settle, then releases the lock.
 */
export async function safeVoiceStop(): Promise<void> {
    const release = await acquireVoiceLock();
    try {
        try { await Voice.stop(); } catch { /* already stopped */ }
        try { await Voice.destroy(); } catch { /* already destroyed */ }
        await settle();
    } finally {
        release();
    }
}

/**
 * Safely start a new Voice session.
 * Acquires the lock, tears down any existing session, settles, starts fresh,
 * then releases the lock.
 */
export async function safeVoiceStart(locale = 'en-US'): Promise<void> {
    const release = await acquireVoiceLock();
    try {
        // Ensure any previous session is fully gone
        try { await Voice.stop(); } catch { /* ok */ }
        try { await Voice.destroy(); } catch { /* ok */ }
        await settle();
        await Voice.start(locale);
    } finally {
        release();
    }
}

/**
 * Safely restart Voice (stop → settle → start) while holding the lock
 * for the entire transition so no other screen can interleave.
 */
export async function safeVoiceRestart(locale = 'en-US'): Promise<void> {
    const release = await acquireVoiceLock();
    try {
        try { await Voice.stop(); } catch { /* ok */ }
        try { await Voice.destroy(); } catch { /* ok */ }
        await settle();
        await Voice.start(locale);
    } finally {
        release();
    }
}
