/**
 * Care persona palette (POC).
 *
 * Deliberately independent of the app's dark/light ThemeContext: a 78+ user
 * needs a warm, high-contrast, light surface with large type regardless of the
 * theme toggle used by the worker-facing views. Keep these few tokens here so
 * all care screens stay visually consistent.
 */

export const COLORS = {
    // Surfaces
    bg: '#FFFFFF',          // warm off-white
    card: '#FFFFFF',
    cardAlt: '#F4ECDF',     // subtle warm panel
    // Text
    text: '#1B2430',        // near-black, high contrast
    textSecondary: '#566072',
    textMuted: '#8A93A3',
    // Lines
    border: '#E7DDCC',
    borderStrong: '#D6C9B2',
    // Actions
    primary: '#2563EB',     // calm blue for primary taps
    primaryDark: '#1D4ED8',
    primarySoft: '#E8EFFF',
    help: '#DC2626',        // Help / SOS
    // Category accents
    orange: '#C2660C',
    orangeSoft: '#FCEBD6',
    neutral: '#64748B',
    neutralSoft: '#EDE7DB',
    indigo: '#4F46E5',
    indigoSoft: '#E7E5FB',
    // Wellbeing bands
    green: '#15803D',
    greenSoft: '#DCFCE7',
    amber: '#F97316',
    amberSoft: '#FFEDD5',
    red: '#DC2626',
    redSoft: '#FDE7E7',
    // Neutral track for the progress ring
    track: '#EAE2D4',
    white: '#FFFFFF',
} as const;

// Soft drop shadow shared across care screens' cards.
export const SHADOW = {
    shadowColor: '#A48B5E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 3,
} as const;

// Type ramp — large by default.
export const TYPE_SCALE = {
    hero: 56,      // the score number
    title: 30,
    heading: 24,
    body: 20,
    label: 16,
} as const;

export const RADIUS = 20;
