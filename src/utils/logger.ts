/**
 * Minimal logger for the mobile app.
 * In dev, logs to console. In prod, could send to a remote service.
 */
export const logger = {
    info: (...args: unknown[]) => {
        if (__DEV__) console.log('[MANTLE]', ...args);
    },
    warn: (...args: unknown[]) => {
        if (__DEV__) console.warn('[MANTLE]', ...args);
    },
    error: (...args: unknown[]) => {
        console.error('[MANTLE]', ...args);
    },
};
