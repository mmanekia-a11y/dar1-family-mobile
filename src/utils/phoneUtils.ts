// US/Canada (NANP) phone formatting. Area codes never start with 1, so a
// leading "1" in any digit stream is always our own injected country code —
// safe to strip unconditionally before re-grouping.

const EMPTY_DISPLAY = '+1 ';

function extractSubscriberDigits(raw: string): string {
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('1')) digits = digits.slice(1);
    return digits.slice(0, 10);
}

/**
 * Formats free-typed input into "+1 (XXX) XXX - XXXX" as the user types.
 * Always keeps the "+1 " prefix visible (even with zero digits entered) — it's
 * plain editable text, not a locked segment, so backspacing through it still
 * works normally.
 *
 * Pass the field's previous value as `previous` (its current state) so a
 * backspace that lands on a punctuation character — "(", ")", "-" — can be
 * detected and treated as deleting the digit next to it too. Without this,
 * removing a punctuation character leaves the digit stream unchanged, so
 * re-formatting produces the exact same string and the field looks frozen.
 */
export function formatPhoneNumber(raw: string, previous?: string): string {
    let digits = extractSubscriberDigits(raw);

    if (previous !== undefined && raw.length < previous.length && digits.length > 0) {
        const prevDigits = extractSubscriberDigits(previous);
        if (digits.length === prevDigits.length) {
            digits = digits.slice(0, -1);
        }
    }

    if (digits.length === 0) return EMPTY_DISPLAY;

    let out = `+1 (${digits.slice(0, 3)}`;
    if (digits.length >= 3) out += ') ';
    if (digits.length > 3) out += digits.slice(3, 6);
    if (digits.length >= 6) out += ' - ';
    if (digits.length > 6) out += digits.slice(6, 10);
    return out;
}

/**
 * Converts a formatted (or raw) phone string to E.164 (+1XXXXXXXXXX) for API
 * calls. Returns '' unless exactly 10 subscriber digits have been entered.
 */
export function toE164(formatted: string): string {
    const digits = extractSubscriberDigits(formatted);
    return digits.length === 10 ? `+1${digits}` : '';
}

/** True once a complete 10-digit US/Canada number has been entered. */
export function isCompletePhoneNumber(formatted: string): boolean {
    return toE164(formatted).length > 0;
}
