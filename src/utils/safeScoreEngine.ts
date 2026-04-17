/**
 * Safe Score Engine
 *
 * Analyzes a speech transcript and returns a score delta (positive = more
 * dangerous, negative = safer) based on weighted keyword matching.
 *
 * Used by BackgroundListener to drive the danger score on ShiftModeScreen.
 */

// ── Keyword Tables ────────────────────────────────────────

/**
 * Words/phrases that push the score DOWN (more dangerous, 100=safe → 1=unsafe).
 */
const DANGER_KEYWORDS: { phrase: string; delta: number; label: string }[] = [
    // Weapons
    { phrase: 'gun',                delta: -30, label: 'Weapon mentioned' },
    { phrase: 'knife',              delta: -30, label: 'Weapon mentioned' },
    { phrase: 'weapon',             delta: -30, label: 'Weapon mentioned' },
    { phrase: 'armed',              delta: -25, label: 'Person reported armed' },
    { phrase: 'shooting',           delta: -35, label: 'Shooting reported' },
    { phrase: 'shot',               delta: -30, label: 'Shot reported' },
    // Physical threat
    { phrase: 'threatening me',     delta: -22, label: 'Direct threat reported' },
    { phrase: 'threatening',        delta: -18, label: 'Threat reported' },
    { phrase: 'attacking',          delta: -25, label: 'Attack reported' },
    { phrase: 'attack me',          delta: -25, label: 'Attack reported' },
    { phrase: 'hit me',             delta: -20, label: 'Physical assault reported' },
    { phrase: 'grabbed me',         delta: -20, label: 'Physical assault reported' },
    { phrase: 'pushed me',          delta: -15, label: 'Physical contact reported' },
    // Confinement / entrapment
    { phrase: "won't let me leave", delta: -22, label: 'Confinement reported' },
    { phrase: "won't let me go",    delta: -22, label: 'Confinement reported' },
    { phrase: 'locked in',          delta: -20, label: 'Locked in reported' },
    { phrase: "can't get out",      delta: -20, label: 'Unable to leave' },
    { phrase: 'blocked the door',   delta: -18, label: 'Exit blocked' },
    // Surveillance / stalking
    { phrase: 'following me',       delta: -20, label: 'Being followed' },
    { phrase: "he's following",     delta: -20, label: 'Being followed' },
    { phrase: "she's following",    delta: -20, label: 'Being followed' },
    { phrase: 'watching me',        delta: -12, label: 'Being watched' },
    // Aggression
    { phrase: 'aggressive',         delta: -14, label: 'Aggression reported' },
    { phrase: 'hostile',            delta: -14, label: 'Hostile person' },
    { phrase: 'yelling at me',      delta: -12, label: 'Verbal aggression' },
    { phrase: 'screaming at me',    delta: -14, label: 'Verbal aggression' },
    { phrase: 'angry',              delta: -8,  label: 'Anger reported' },
    // Fear indicators
    { phrase: "i'm scared",         delta: -12, label: 'Fear reported' },
    { phrase: 'im scared',          delta: -12, label: 'Fear reported' },
    { phrase: "i'm afraid",         delta: -12, label: 'Fear reported' },
    { phrase: 'im afraid',          delta: -12, label: 'Fear reported' },
    { phrase: 'frightened',         delta: -10, label: 'Fear reported' },
    { phrase: 'uncomfortable',      delta: -6,  label: 'Discomfort reported' },
    // Suspicious environment
    { phrase: 'suspicious',         delta: -8,  label: 'Suspicious activity' },
    { phrase: 'stranger',           delta: -6,  label: 'Unknown person present' },
    { phrase: 'intruder',           delta: -20, label: 'Intruder reported' },
    // Escalation signals
    { phrase: 'call the police',    delta: -22, label: 'Police requested' },
    { phrase: 'call police',        delta: -22, label: 'Police requested' },
    { phrase: 'someone help',       delta: -20, label: 'Help requested' },
    { phrase: 'need help',          delta: -15, label: 'Help requested' },
];

/**
 * Words/phrases that push the score UP (safer, 100=safe → 1=unsafe).
 */
const SAFE_KEYWORDS: { phrase: string; delta: number; label: string }[] = [
    // Explicit safety
    { phrase: 'all clear',          delta: 18, label: 'All clear reported' },
    { phrase: 'all good',           delta: 15, label: 'All good reported' },
    { phrase: "i'm fine",           delta: 12, label: 'Worker confirmed safe' },
    { phrase: 'im fine',            delta: 12, label: 'Worker confirmed safe' },
    { phrase: 'feeling fine',       delta: 10, label: 'Worker confirmed safe' },
    { phrase: 'safe now',           delta: 15, label: 'Safety confirmed' },
    { phrase: "i'm safe",           delta: 12, label: 'Safety confirmed' },
    { phrase: 'im safe',            delta: 12, label: 'Safety confirmed' },
    { phrase: 'no issues',          delta: 10, label: 'No issues reported' },
    { phrase: 'everything is fine', delta: 12, label: 'Situation normal' },
    { phrase: "everything's fine",  delta: 12, label: 'Situation normal' },
    { phrase: 'no problem',         delta: 8,  label: 'No problem reported' },
    // Leaving / completing visit
    { phrase: 'leaving now',        delta: 14, label: 'Leaving location' },
    { phrase: 'on my way out',      delta: 12, label: 'Leaving location' },
    { phrase: 'heading out',        delta: 10, label: 'Leaving location' },
    { phrase: 'back at the car',    delta: 14, label: 'Safely at vehicle' },
    { phrase: 'back at my car',     delta: 14, label: 'Safely at vehicle' },
    { phrase: 'back at base',       delta: 16, label: 'Back at base' },
    { phrase: 'back at the office', delta: 14, label: 'Back at office' },
    { phrase: 'finished the visit', delta: 12, label: 'Visit completed' },
    { phrase: 'visit complete',     delta: 12, label: 'Visit completed' },
    // Environment calm
    { phrase: 'patient is calm',    delta: 10, label: 'Patient calm' },
    { phrase: 'calmed down',        delta: 10, label: 'Situation de-escalated' },
    { phrase: 'de-escalated',       delta: 14, label: 'Situation de-escalated' },
    { phrase: 'secured',            delta: 15, label: 'Area secured' },
    { phrase: 'secure',             delta: 8,  label: 'Area secure' },
    // Check-in language
    { phrase: 'just checking in',   delta: 8,  label: 'Routine check-in' },
    { phrase: 'checking in',        delta: 6,  label: 'Routine check-in' },
    { phrase: 'on schedule',        delta: 6,  label: 'On schedule' },
];

// ── Types ─────────────────────────────────────────────────

export type ScoreDirection = 'danger' | 'safe';

export interface ScoreEvent {
    delta: number;
    direction: ScoreDirection;
    label: string;
    matchedPhrase: string;
    transcript: string;
}

// ── Engine ────────────────────────────────────────────────

/**
 * Analyze a transcript and return ALL matching score events (one per keyword hit).
 * Callers should sum the deltas or apply the highest-magnitude match.
 */
export function analyzeTranscript(transcript: string): ScoreEvent[] {
    const normalized = transcript.toLowerCase().trim();
    const events: ScoreEvent[] = [];

    for (const kw of DANGER_KEYWORDS) {
        if (normalized.includes(kw.phrase)) {
            events.push({
                delta: kw.delta,
                direction: 'danger',
                label: kw.label,
                matchedPhrase: kw.phrase,
                transcript,
            });
        }
    }

    for (const kw of SAFE_KEYWORDS) {
        if (normalized.includes(kw.phrase)) {
            events.push({
                delta: kw.delta,
                direction: 'safe',
                label: kw.label,
                matchedPhrase: kw.phrase,
                transcript,
            });
        }
    }

    // If both danger and safe phrases are present, return all — let the caller decide
    return events;
}

/**
 * Convenience: return the single highest-magnitude score event from a transcript,
 * or null if no keywords matched.
 */
export function getTopScoreEvent(transcript: string): ScoreEvent | null {
    const events = analyzeTranscript(transcript);
    if (events.length === 0) return null;
    return events.reduce((best, e) =>
        Math.abs(e.delta) > Math.abs(best.delta) ? e : best
    );
}
