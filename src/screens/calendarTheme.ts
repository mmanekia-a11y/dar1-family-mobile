// Shared palette for the calendar screen and its modals (event sheet,
// search, card-scan). Kept in its own module so those modals don't have to
// import from CalendarScreen.tsx and create a circular dependency.

export const DARK = {
    bg:          '#191B21',
    card:        '#191B21',
    border:      'rgba(255,255,255,0.07)',
    text:        '#FFFFFF',
    textSec:     '#6B7280',
    textDim:     '#374151',
    icon:        'rgba(255,255,255,0.78)',
    blue:        '#FFFFFF',
    accentFg:    '#191B21',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    surface:     'rgba(255,255,255,0.05)',
    addButton:   '#1e1e1e',
    pill:        'rgba(255,255,255,0.08)',
    nextUpBg:    'rgba(255,255,255,0.04)',
    sheet:       '#23262F',
    input:       'rgba(255,255,255,0.06)',
    inputBorder: 'rgba(255,255,255,0.10)',
    placeholder: 'rgba(255,255,255,0.25)',
    pickerBg:    '#2C2F3A',
} as const;

export const LIGHT = {
    bg:          '#f7f7f7',
    card:        '#ffffff',
    border:      'rgba(0,0,0,0.09)',
    text:        '#0F172A',
    textSec:     '#6B7280',
    textDim:     '#C4C8D0',
    icon:        'rgba(0,0,0,0.65)',
    blue:        '#0F172A',
    accentFg:    '#FFFFFF',
    green:       '#22C55E',
    amber:       '#F59E0B',
    red:         '#EF4444',
    surface:     '#ffffff',
    pill:        'rgba(0,0,0,0.06)',
    nextUpBg:    '#ffffff',
    sheet:       '#ffffff',
    addButton:   '#ffffff',
    input:       '#F3F4F6',
    inputBorder: 'rgba(0,0,0,0.08)',
    placeholder: 'rgba(0,0,0,0.25)',
    pickerBg:    '#F3F4F6',
} as const;

export type Palette = Record<keyof typeof DARK, string>;
