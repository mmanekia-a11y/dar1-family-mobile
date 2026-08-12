/**
 * Dar1 AI utilities.
 *
 * detectDuressPhrase         — fuzzy check for user's silent safety phrase in transcript
 * generateFamilyBriefing     — Claude-generated alert to family on duress trigger
 * generateWellbeingSuggestions — Claude-generated per-metric health tips
 */

import { apiRequest } from './apiClient';
import { logger } from './logger';

// ── Duress phrase detection ───────────────────────────────

/**
 * Returns true when the transcript contains the duress phrase.
 * Comparison is case-insensitive and ignores leading/trailing punctuation
 * so that STT quirks ("can you call my son." vs "can you call my son") don't
 * cause false negatives.
 */
export function detectDuressPhrase(
    transcript: string,
    duressPhrase: string,
): boolean {
    if (!duressPhrase.trim()) return false;

    const normalise = (s: string) =>
        s.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();

    return normalise(transcript).includes(normalise(duressPhrase));
}

// ── Family briefing generation ────────────────────────────

export interface BriefingContext {
    personName: string;
    locationLabel?: string | null;
    wellbeingScore?: number | null;
    heartRateBpm?: number | null;
    pendingRoutineItems?: string[];
    transcript?: string;
    triggeredAt: string;
}

const FALLBACK_TEMPLATE = (ctx: BriefingContext): string => {
    const items =
        ctx.pendingRoutineItems && ctx.pendingRoutineItems.length > 0
            ? `Pending today: ${ctx.pendingRoutineItems.join(', ')}.`
            : '';
    const hr = ctx.heartRateBpm ? ` Heart rate: ${ctx.heartRateBpm} bpm.` : '';
    const score = ctx.wellbeingScore != null ? ` Wellbeing score: ${ctx.wellbeingScore}.` : '';
    const loc = ctx.locationLabel ? ` Last known location: ${ctx.locationLabel}.` : '';
    return (
        `ALERT from Dar1 — ${ctx.personName} used their silent safety phrase at ${ctx.triggeredAt}.` +
        loc + score + hr + (items ? ` ${items}` : '') +
        ' Please call them or contact emergency services if you cannot reach them.'
    );
};

/**
 * Generates a natural-language alert message for family members.
 * Uses the Claude backend proxy; falls back to a template if the call fails.
 *
 * Pass as much context as available — the more context, the better the briefing.
 */
export async function generateFamilyBriefing(ctx: BriefingContext): Promise<string> {
    const prompt = `You are Dar1, an AI safety assistant. A person named ${ctx.personName} just used their silent duress phrase at ${ctx.triggeredAt}.

Context:
- Location: ${ctx.locationLabel ?? 'unknown'}
- Wellbeing score: ${ctx.wellbeingScore ?? 'unavailable'}/100
- Heart rate: ${ctx.heartRateBpm ?? 'unavailable'} bpm
- Routine items not yet completed today: ${ctx.pendingRoutineItems?.join(', ') || 'none'}
- Last heard phrase (transcript excerpt): "${ctx.transcript ?? ''}"

Write a calm, clear, one-paragraph alert message to send to ${ctx.personName}'s family. Include: what happened, the time, any relevant health or routine context, and what action to take. Do not be alarming beyond what is warranted. Keep it under 80 words.`;

    try {
        const response = await apiRequest<{ text: string }>('/ai/prompt', {
            method: 'POST',
            body: { prompt },
        });
        const text: string = (response as any)?.text ?? '';
        if (text.trim().length > 20) return text.trim();
        return FALLBACK_TEMPLATE(ctx);
    } catch (e) {
        logger.warn('[dar1AI] generateFamilyBriefing failed, using fallback template:', e);
        return FALLBACK_TEMPLATE(ctx);
    }
}

// ── Wellbeing AI Suggestions ──────────────────────────────

export type WellbeingMetricType =
    | 'safeScore' | 'heartRate' | 'spo2' | 'temperature' | 'sleep' | 'steps';

export interface WellbeingSuggestionContext {
    metric:           WellbeingMetricType;
    currentValue:     number | null;
    weekHistory:      number[];     // last 7 values, oldest→newest
    unit:             string;       // "BPM", "%", "°F", "hrs", "steps", "pts"
    routineAdherence?: number;      // 0–100; include for safeScore metric
    missedItems?:     string[];     // names of missed routine items today
    personName?:      string;
}

export interface WellbeingSuggestion {
    title: string;
    body:  string;
}

const METRIC_DESCRIPTIONS: Record<WellbeingMetricType, string> = {
    safeScore:   'overall wellbeing score (composite of routine adherence, health vitals, and device safety)',
    heartRate:   'resting heart rate in BPM',
    spo2:        'blood oxygen saturation (SpO₂) as a percentage',
    temperature: 'body temperature in degrees Fahrenheit',
    sleep:       'nightly sleep duration in hours',
    steps:       'daily step count',
};

/**
 * Generate 2–3 personalised, actionable AI suggestions for a given health
 * metric based on the person's real data. Returns [] on failure; callers
 * should fall back to static suggestions.
 */
export async function generateWellbeingSuggestions(
    ctx: WellbeingSuggestionContext,
): Promise<WellbeingSuggestion[]> {
    const metricDesc = METRIC_DESCRIPTIONS[ctx.metric];
    const historyStr = ctx.weekHistory
        .map((v, i) => {
            const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Today'];
            return `${DAYS[i] ?? `Day ${i + 1}`}: ${v} ${ctx.unit}`;
        })
        .join(', ');

    const missedSection = ctx.missedItems?.length
        ? `\nMissed routine items today: ${ctx.missedItems.join(', ')}.`
        : '';

    const adherenceSection = ctx.routineAdherence != null
        ? `\nRoutine adherence today: ${ctx.routineAdherence}%.`
        : '';

    const prompt = `You are an in-home care AI assistant. The person${ctx.personName ? ` named ${ctx.personName}` : ''} has the following health data:

Metric: ${metricDesc}
Current value: ${ctx.currentValue ?? 'unavailable'} ${ctx.unit}
Last 7 days: ${historyStr}${adherenceSection}${missedSection}

Generate 2-3 personalised, actionable suggestions to help improve or maintain this metric. Each needs a short title (4-8 words) and a specific, practical explanation (1-2 sentences, under 30 words). Be warm, encouraging, and concrete — not generic.

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "suggestions": [
    { "title": "...", "body": "..." },
    { "title": "...", "body": "..." }
  ]
}`;

    try {
        const response = await apiRequest<{ text: string }>('/ai/prompt', {
            method: 'POST',
            body: { prompt },
        });
        const text: string = (response as any)?.text ?? '';
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) throw new Error('No JSON in response');
        const parsed = JSON.parse(match[0]);
        if (Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0) {
            return parsed.suggestions.slice(0, 3) as WellbeingSuggestion[];
        }
        throw new Error('Empty suggestions array');
    } catch (e) {
        logger.warn('[dar1AI] generateWellbeingSuggestions failed, caller falls back to static suggestions:', e);
        return [];
    }
}
