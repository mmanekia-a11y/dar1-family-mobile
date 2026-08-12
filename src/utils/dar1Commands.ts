/**
 * Dar1 in-app command parser.
 *
 * Sends a transcript to Claude and gets back a structured CommandIntent so
 * Dar1Screen can execute it directly — add calendar events, send chat messages,
 * navigate to screens, etc.
 *
 * Falls back to regex heuristics when the AI call fails so the feature
 * degrades gracefully offline.
 */

import { apiRequest } from './apiClient';
import { logger } from './logger';
import { normalizeCategory } from '../care/mockData';
import type { RoutineCategory } from '../types';

// ── Intent types ──────────────────────────────────────────

export type CommandAction =
    | 'add_calendar'
    | 'send_chat'
    | 'show_document'
    | 'navigate'
    | 'call_family'
    | 'emergency_sos'
    | 'none';

export interface AddCalendarParams {
    title: string;
    time: string;           // "HH:MM" 24-hour
    dateOffset: number;     // 0 = today, 1 = tomorrow, etc.
    category: RoutineCategory;
}

export interface SendChatParams {
    message: string;
}

export interface ShowDocumentParams {
    document: string;       // raw label, e.g. "driver's licence"
}

export interface NavigateParams {
    screen: string;         // raw label, e.g. "settings", "calendar", "wallet"
}

export interface CallFamilyParams {
    message?: string;       // optional message to relay
}

export type CommandIntent =
    | { action: 'add_calendar';  params: AddCalendarParams }
    | { action: 'send_chat';     params: SendChatParams }
    | { action: 'show_document'; params: ShowDocumentParams }
    | { action: 'navigate';      params: NavigateParams }
    | { action: 'call_family';   params: CallFamilyParams }
    | { action: 'emergency_sos'; params: Record<string, never> }
    | { action: 'none' };

// ── AI parser ─────────────────────────────────────────────

const SYSTEM_PROMPT = `You are Dar1, an in-app AI assistant for a home care app.
Your job is to parse a voice transcript and identify if it contains a user command.

Supported commands:
- add_calendar: Adding something to the calendar/schedule (e.g. "Add yoga class tomorrow at 5pm")
- send_chat: Sending a message in the group chat (e.g. "Text in the groupchat I am okay")
- show_document: Showing a document from the wallet (e.g. "Show my driver's licence", "Open my insurance card")
- navigate: Navigating to a screen (e.g. "Open settings", "Take me to the calendar", "Go to my people")
- call_family: Alerting or calling family (e.g. "Call my family", "Alert Sarah", "Contact my caregiver", "Notify my daughter")
- emergency_sos: Requesting emergency help (e.g. "Help me", "SOS", "I need help", "Call 911", "Call an ambulance")
- none: Normal conversation, not a command

Respond ONLY with valid JSON, no markdown:
{
  "action": "add_calendar" | "send_chat" | "show_document" | "navigate" | "call_family" | "emergency_sos" | "none",
  "params": { ... } | null
}

For add_calendar params:
{ "title": "<event name>", "time": "<HH:MM 24h>", "dateOffset": <0=today|1=tomorrow|2=day after...>, "category": "health_medical"|"financial_legal"|"home_services"|"social_community"|"personal_errands"|"other" }

For send_chat params:
{ "message": "<the exact message to send, extracted from the transcript>" }

For show_document params:
{ "document": "<document type mentioned>" }

For navigate params:
{ "screen": "<screen name mentioned, e.g. calendar, settings, wallet, my people, location, wellbeing, activity>" }

For call_family params:
{ "message": "<optional message to relay to family, or null>" }

For emergency_sos and none: { "params": null }`;

export async function parseCommand(transcript: string): Promise<CommandIntent> {
    if (!transcript.trim()) return { action: 'none' };

    // Fast-path: regex is synchronous and covers the common cases clearly.
    // Only fall through to the AI when regex finds nothing.
    const fast = fallbackParse(transcript);
    if (fast.action !== 'none') return fast;

    try {
        const response = await apiRequest<{ text: string }>('/ai/prompt', {
            method: 'POST',
            body: {
                prompt: `${SYSTEM_PROMPT}\n\nTranscript: "${transcript}"`,
            },
        });

        const text: string = (response as any)?.text ?? '';
        const match = text.match(/\{[\s\S]*\}/);
        if (!match) return fallbackParse(transcript);

        const parsed = JSON.parse(match[0]);
        if (!parsed.action || parsed.action === 'none') return { action: 'none' };

        return buildIntent(parsed.action, parsed.params);
    } catch (e) {
        logger.warn('[dar1Commands] parseCommand AI call failed, using regex fallback:', e);
        return fallbackParse(transcript);
    }
}

function buildIntent(action: string, params: any): CommandIntent {
    switch (action) {
        case 'add_calendar':
            return {
                action: 'add_calendar',
                params: {
                    title:      params?.title      ?? 'New event',
                    time:       params?.time       ?? '09:00',
                    dateOffset: params?.dateOffset ?? 0,
                    category:   normalizeCategory(params?.category),
                },
            };
        case 'send_chat':
            return {
                action: 'send_chat',
                params: { message: params?.message ?? '' },
            };
        case 'show_document':
            return {
                action: 'show_document',
                params: { document: params?.document ?? '' },
            };
        case 'navigate':
            return {
                action: 'navigate',
                params: { screen: params?.screen ?? '' },
            };
        case 'call_family':
            return {
                action: 'call_family',
                params: { message: params?.message ?? undefined },
            };
        case 'emergency_sos':
            return { action: 'emergency_sos', params: {} };
        default:
            return { action: 'none' };
    }
}

// ── Regex fallback ────────────────────────────────────────

function fallbackParse(transcript: string): CommandIntent {
    const t = transcript.toLowerCase();

    // add_calendar — "add … to the calendar for tomorrow/today at HH:MM"
    const calMatch = t.match(/add (.+?) (?:to(?: the)? calendar|as an? (?:event|appointment))(?:.*?(?:for )?(tomorrow|today))?(?:.*?at (\d{1,2}(?::\d{2})?\s*(?:am|pm)?))?/i);
    if (calMatch) {
        const title      = calMatch[1]?.trim() ?? 'New event';
        const dateOffset = calMatch[2]?.toLowerCase() === 'tomorrow' ? 1 : 0;
        const rawTime    = calMatch[3];
        const time       = rawTime ? parseTime(rawTime) : '09:00';
        return { action: 'add_calendar', params: { title, time, dateOffset, category: 'other' } };
    }

    // send_chat — "text/message/send in the groupchat …"
    const chatMatch = t.match(/(?:text|message|send|say)(?: in(?: the)? (?:group\s?chat|chat|group))?\s+(.+)/i);
    if (chatMatch) {
        return { action: 'send_chat', params: { message: chatMatch[1].trim() } };
    }

    // show_document
    if (/(?:show|open|display|find)(?: my)?.*(license|licence|passport|insurance|id card|medical|prescription)/i.test(t)) {
        const docMatch = t.match(/(license|licence|passport|insurance|id card|medical|prescription)/i);
        return { action: 'show_document', params: { document: docMatch?.[1] ?? 'document' } };
    }

    // navigate
    if (/(?:go to|open|take me to|show me)\s+(.+)/i.test(t)) {
        const navMatch = t.match(/(?:go to|open|take me to|show me)\s+(.+)/i);
        return { action: 'navigate', params: { screen: navMatch?.[1].trim() ?? '' } };
    }

    // emergency_sos — short distress phrases (guard against long sentences that just mention "help")
    if (
        /\b(sos|mayday)\b/i.test(t) ||
        /^(?:help(?: me)?|i need help|call 911|call an? ambulance|call the police|call emergency)[\s!.]*$/i.test(t.trim())
    ) {
        return { action: 'emergency_sos', params: {} };
    }

    // call_family — must explicitly mention contacting a person or family
    if (/(?:call|contact|alert|notify|reach)(?: my)?\s+(?:family|son|daughter|child|caregiver|carer|sarah|michael|lisa|nurse|doctor)/i.test(t)) {
        const msgMatch = t.match(/(?:tell|say|and say|let them know)\s+(.+)/i);
        return { action: 'call_family', params: { message: msgMatch?.[1]?.trim() } };
    }

    return { action: 'none' };
}

function parseTime(raw: string): string {
    const m = raw.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i);
    if (!m) return '09:00';
    let h = parseInt(m[1], 10);
    const min = m[2] ? parseInt(m[2], 10) : 0;
    const period = m[3]?.toLowerCase();
    if (period === 'pm' && h < 12) h += 12;
    if (period === 'am' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
