/**
 * Claude AI Service for emergency audio transcription and analysis
 * (replaces the previous Gemini implementation)
 */

import type { IncidentCategory } from '../types';
import RNFS from 'react-native-fs';
import Config from 'react-native-config';

const CLAUDE_API_KEY = Config.CLAUDE_API_KEY;
const CLAUDE_MODEL = 'claude-sonnet-4-6';
const CLAUDE_API_URL = 'https://api.anthropic.com/v1/messages';

async function callClaude(prompt: string, maxTokens = 512): Promise<string> {
    if (!CLAUDE_API_KEY) {
        throw new Error('CLAUDE_API_KEY is not configured');
    }

    const response = await fetch(CLAUDE_API_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-api-key': CLAUDE_API_KEY,
            'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
            model: CLAUDE_MODEL,
            max_tokens: maxTokens,
            messages: [{ role: 'user', content: prompt }],
        }),
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Claude API error: ${response.status} ${errorText}`);
    }

    const data = await response.json();
    return data.content?.[0]?.text ?? '';
}

export type GeminiResponse = {
    category: IncidentCategory;
    description: string;
    location?: string;
    details: string[];
};

export type TranscriptionCallback = (text: string) => void;

/**
 * Start real-time transcription session.
 * Claude does not have a WebSocket live audio API, so this uses a polling-style
 * stub that resolves immediately. Audio chunks are collected externally and
 * the final result is produced by analyzeEmergencyText.
 */
export async function startRealtimeTranscription(
    _onTranscription: TranscriptionCallback,
    _onComplete: (result: GeminiResponse) => void,
    _onError: (error: Error) => void
): Promise<() => void> {
    // Claude does not support a live audio WebSocket stream.
    // Return a no-op cleanup; callers should record audio separately
    // and call analyzeEmergencyText / transcribeAudioFile when done.
    console.log('[Claude] startRealtimeTranscription: live audio not supported, using stub');
    return () => {};
}

/**
 * Placeholder for sending audio chunks (not applicable for Claude).
 */
export async function sendAudioChunk(
    _sessionId: string,
    _audioData: string
): Promise<void> {
    console.log('[Claude] sendAudioChunk: no-op (live audio not supported)');
}

/**
 * Analyze emergency transcription text using Claude.
 */
export async function analyzeEmergencyAudio(
    transcription: string
): Promise<GeminiResponse> {
    return analyzeEmergencyText(transcription);
}

/**
 * Analyze text input for emergency details using Claude.
 */
export async function analyzeEmergencyText(text: string): Promise<GeminiResponse> {
    console.log('[Claude] Analyzing emergency text:', text);

    try {
        const prompt = `You are an emergency dispatcher AI. Analyze this emergency report and extract:
1. Emergency category (MEDICAL, FIRE, or SECURITY)
2. Brief description
3. Location (if mentioned)
4. Key details

Emergency report: "${text}"

Respond ONLY with valid JSON in this exact format (no markdown, no extra text):
{
  "category": "MEDICAL" | "FIRE" | "SECURITY",
  "description": "brief description",
  "location": "location if mentioned or null",
  "details": ["detail1", "detail2"]
}`;

        const responseText = await callClaude(prompt);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in Claude response');

        const parsed = JSON.parse(jsonMatch[0]);
        console.log('[Claude] analyzeEmergencyText result:', parsed);
        return parsed;
    } catch (error) {
        console.error('[Claude] analyzeEmergencyText failed:', error);
        return fallbackTextAnalysis(text);
    }
}

/**
 * Generate contextual AI advice for the timeline based on incident details.
 */
export async function generateTimelineAdvice(
    category: IncidentCategory,
    description: string
): Promise<string[]> {
    try {
        const prompt = `You are an emergency response AI advisor. An incident has been reported:

Category: ${category}
Description: "${description}"

Provide 2-3 concise, actionable pieces of advice for the people on scene. Each should be 1-2 sentences. Focus on immediate safety, first aid, and what to do until professional help arrives.

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "advice": ["advice1", "advice2", "advice3"]
}`;

        const responseText = await callClaude(prompt);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in advice response');

        const parsed = JSON.parse(jsonMatch[0]);
        return parsed.advice ?? [];
    } catch (error) {
        console.error('[Claude] generateTimelineAdvice failed:', error);
        return [];
    }
}

/**
 * Generate AI action items (dispatch, resource allocation) for an incident.
 */
export async function generateActionItems(
    category: IncidentCategory,
    description: string
): Promise<string[]> {
    try {
        const prompt = `You are an AI emergency dispatch system. Based on this incident:

Category: ${category}
Description: "${description}"

Generate 1-2 realistic dispatch action logs. Each should look like a system log with units being dispatched, ETAs, and actions being taken. Use the format:
"> Dispatching [unit type]...\\n> UNIT: [Unit Name]\\n> ETA: [time]"

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "actions": ["action1", "action2"]
}`;

        const responseText = await callClaude(prompt);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in actions response');

        const parsed = JSON.parse(jsonMatch[0]);
        return parsed.actions ?? [];
    } catch (error) {
        console.error('[Claude] generateActionItems failed:', error);
        return [];
    }
}

// ── Audio Transcription ───────────────────────────────────

export interface TranscriptionResult {
    transcription: string;
    keyFacts: string[];
}

/**
 * Transcribe a recorded audio file.
 * Claude does not accept raw audio files, so this reads the file to verify
 * it exists then returns an empty transcription. Pass the transcribed text
 * obtained by other means (e.g. on-device speech recognition) to
 * analyzeEmergencyText for full analysis.
 */
export async function transcribeAudioFile(
    fileUri: string,
    _category: IncidentCategory,
): Promise<TranscriptionResult> {
    try {
        const path = fileUri.replace(/^file:\/\//, '');
        const exists = await RNFS.exists(path);
        if (!exists) throw new Error('Audio file not found');

        console.log('[Claude] transcribeAudioFile: audio transcription not supported, returning empty');
        return { transcription: '', keyFacts: [] };
    } catch (e) {
        console.warn('[Claude] transcribeAudioFile failed:', e);
        return { transcription: '', keyFacts: [] };
    }
}

// ── Conversation-Aware Features ───────────────────────────

export interface ConversationMessage {
    sender: string;
    content: string;
}

/**
 * Generate 3 suggested replies based on the last few messages in the timeline.
 */
export async function generateSuggestedReplies(
    messages: ConversationMessage[],
    category: IncidentCategory,
    isResponder: boolean,
    liveTranscript?: string,
): Promise<string[]> {
    const FALLBACKS = isResponder
        ? ['Help is on the way', 'ETA 5 minutes', 'Are you safe?']
        : ["I'm safe", 'Need more help', 'Call 911'];

    if (messages.length === 0) return FALLBACKS;

    try {

        const role = isResponder ? 'emergency responder' : 'person in the emergency';
        const recentChat = messages.slice(-6).map(m => `${m.sender}: ${m.content}`).join('\n');
        const transcriptSection = liveTranscript?.trim()
            ? `\nLive voice transcript (what the person is currently saying): "${liveTranscript.trim()}"`
            : '';

        const prompt = `Emergency: ${category}. Role: ${role}.
Last 6 messages:
${recentChat}${transcriptSection}

Generate exactly 3 short suggested replies (under 8 words each) that the ${role} would realistically say next. If a live transcript is provided, let it influence the suggestions.

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "replies": ["reply1", "reply2", "reply3"]
}`;

        const responseText = await callClaude(prompt, 256);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in replies response');

        const data = JSON.parse(jsonMatch[0]);
        return Array.isArray(data.replies) && data.replies.length >= 3
            ? data.replies.slice(0, 3)
            : FALLBACKS;
    } catch (e) {
        console.error('[Claude] generateSuggestedReplies failed:', e);
        return FALLBACKS;
    }
}

export interface IncidentContext {
    summary: string;
    keyFacts: string[];
}

/**
 * Extract a live context summary from the conversation so far.
 */
export async function extractIncidentContext(
    messages: ConversationMessage[],
    category: IncidentCategory,
    liveTranscript?: string,
): Promise<IncidentContext | null> {
    if (messages.length < 2) return null;

    try {
        const recent = messages.slice(-10).map(m => `${m.sender}: ${m.content}`).join('\n');
        const transcriptSection = liveTranscript?.trim()
            ? `\nLive voice transcript (currently being spoken): "${liveTranscript.trim()}"`
            : '';

        const prompt = `Emergency type: ${category ?? 'unknown'}

Conversation:
${recent}${transcriptSection}

Summarize the current situation in one sentence and list up to 3 key facts (location, injuries, immediate danger, actions taken). If a live transcript is provided, incorporate it into the summary. Be brief and factual.

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "summary": "one sentence situation summary",
  "keyFacts": ["fact1", "fact2"]
}`;

        const responseText = await callClaude(prompt, 256);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in context response');

        const parsed = JSON.parse(jsonMatch[0]);
        return {
            summary: parsed.summary ?? '',
            keyFacts: parsed.keyFacts ?? [],
        };
    } catch (e) {
        console.warn('[Claude] extractIncidentContext failed:', e);
        return null;
    }
}

const SOP_CONTEXT: Record<string, string> = {
    MEDICAL: `
- Check responsiveness; call for help immediately
- Verify airway, breathing, circulation (ABCs)
- Begin CPR if no pulse (100-120 compressions/min)
- Apply AED if available
- Control bleeding with direct pressure
- Do not move patient if spinal injury suspected
- Keep patient warm; monitor until EMS arrives`,
    FIRE: `
- Activate nearest fire alarm pull station
- Call 911 immediately
- Evacuate via stairs (no elevators)
- Close doors to contain fire and smoke
- If trapped: seal door gaps, signal from window
- Account for all personnel at assembly point`,
    SECURITY: `
- Move to a safe, secure location immediately
- Lock or barricade doors
- Silence phones; stay quiet and out of sight
- Do not open doors until official all-clear
- Call 911 only when safe to do so
- Provide: your location, threat description, number of people`,
};

export interface CategoryFollowUp {
    question: string;
    replies: string[];
}

/**
 * After a category is confirmed, generate the first SOP-driven triage question
 * and 3 quick-reply options the user can tap.
 */
export async function generateCategoryFollowUp(
    category: 'MEDICAL' | 'FIRE' | 'SECURITY',
): Promise<CategoryFollowUp> {
    const FALLBACKS: Record<string, CategoryFollowUp> = {
        MEDICAL: { question: 'Is the person conscious and breathing?', replies: ['Yes, conscious', 'Not breathing', 'Unconscious but breathing'] },
        FIRE: { question: 'Has everyone evacuated the area?', replies: ['Area is clear', 'People still inside', 'Evacuation in progress'] },
        SECURITY: { question: 'Are you currently in a safe location?', replies: ["Yes, I'm safe", 'Not safe yet', 'Barricaded inside'] },
    };

    try {
        const sop = SOP_CONTEXT[category];
        const prompt = `You are an emergency response AI. A ${category} emergency was just reported.

Standard Operating Procedure for ${category}:
${sop}

Generate ONE critical triage question to ask immediately (based on SOP priorities, under 12 words), and 3 concise reply options the person could tap (each under 6 words).

Respond ONLY with valid JSON (no markdown, no extra text):
{
  "question": "Is the person conscious?",
  "replies": ["Yes, conscious", "No, unconscious", "Hard to tell"]
}`;

        const responseText = await callClaude(prompt, 256);
        const jsonMatch = responseText.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error('No JSON in response');

        const data = JSON.parse(jsonMatch[0]);
        if (data.question && Array.isArray(data.replies) && data.replies.length >= 3) {
            return { question: data.question, replies: data.replies.slice(0, 3) };
        }
        return FALLBACKS[category];
    } catch (e) {
        console.error('[Claude] generateCategoryFollowUp failed:', e);
        return FALLBACKS[category];
    }
}

/**
 * Fallback text analysis using simple pattern matching.
 */
function fallbackTextAnalysis(text: string): GeminiResponse {
    const lowerText = text.toLowerCase();

    let category: IncidentCategory = 'MEDICAL';
    if (
        lowerText.includes('fire') ||
        lowerText.includes('smoke') ||
        lowerText.includes('burning') ||
        lowerText.includes('flames')
    ) {
        category = 'FIRE';
    } else if (
        lowerText.includes('security') ||
        lowerText.includes('threat') ||
        lowerText.includes('intruder') ||
        lowerText.includes('suspicious') ||
        lowerText.includes('attack') ||
        lowerText.includes('weapon')
    ) {
        category = 'SECURITY';
    }

    return {
        category,
        description: text.slice(0, 100),
        details: [text],
    };
}
