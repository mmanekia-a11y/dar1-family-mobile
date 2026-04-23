import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeMode = 'dark' | 'light';

export interface ThemeColors {
    // Backgrounds
    bg: string;
    bgSecondary: string;
    bgTertiary: string;
    bgCard: string;
    // Borders
    border: string;
    borderStrong: string;
    borderSubtle: string;
    // Text
    text: string;
    textSecondary: string;
    textMuted: string;
    textDisabled: string;
    // Accents (same in both modes)
    accent: string;
    accentRed: string;
    accentOrange: string;
    accentGreen: string;
    accentYellow: string;
    accentPurple: string;
    // Status bar style
    statusBar: 'light-content' | 'dark-content';
    isDark: boolean;
}

export const darkColors: ThemeColors = {
    bg: '#0a0f1a',
    bgSecondary: '#1e293b',
    bgTertiary: '#0f172a',
    bgCard: '#1e293b',
    border: '#1e293b',
    borderStrong: '#334155',
    borderSubtle: 'rgba(255,255,255,0.06)',
    text: '#f1f5f9',
    textSecondary: '#94a3b8',
    textMuted: '#475569',
    textDisabled: '#334155',
    accent: '#3b82f6',
    accentRed: '#ef4444',
    accentOrange: '#f97316',
    accentGreen: '#10b981',
    accentYellow: '#f59e0b',
    accentPurple: '#6366f1',
    statusBar: 'light-content',
    isDark: true,
};

export const lightColors: ThemeColors = {
    bg: '#f8fafc',
    bgSecondary: '#ffffff',
    bgTertiary: '#e2e8f0',
    bgCard: '#ffffff',
    border: '#cbd5e1',
    borderStrong: '#94a3b8',
    borderSubtle: 'rgba(0,0,0,0.08)',
    text: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    textDisabled: '#94a3b8',
    accent: '#1d4ed8',
    accentRed: '#dc2626',
    accentOrange: '#ea580c',
    accentGreen: '#059669',
    accentYellow: '#b45309',
    accentPurple: '#4338ca',
    statusBar: 'dark-content',
    isDark: false,
};

const THEME_KEY = '@mantle/theme';

interface ThemeContextType {
    mode: ThemeMode;
    colors: ThemeColors;
    toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType>({
    mode: 'dark',
    colors: darkColors,
    toggleTheme: () => { },
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
    const [mode, setMode] = useState<ThemeMode>('dark');

    useEffect(() => {
        AsyncStorage.getItem(THEME_KEY)
            .then(stored => {
                if (stored === 'light' || stored === 'dark') {
                    setMode(stored);
                }
            })
            .catch(() => { });
    }, []);

    const toggleTheme = useCallback(() => {
        setMode(prev => {
            const next = prev === 'dark' ? 'light' : 'dark';
            AsyncStorage.setItem(THEME_KEY, next).catch(() => { });
            return next;
        });
    }, []);

    const colors = mode === 'dark' ? darkColors : lightColors;

    return (
        <ThemeContext.Provider value={{ mode, colors, toggleTheme }}>
            {children}
        </ThemeContext.Provider>
    );
}

export function useTheme(): ThemeContextType {
    return useContext(ThemeContext);
}

export default ThemeContext;
