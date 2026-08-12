import { useEffect, useRef, useState } from 'react';
import { subscribeToLocation, type LocationCoords } from './locationService';

export { type LocationCoords };

/**
 * Subscribe to the shared GPS watcher. Delivers every location update to
 * `onUpdate` (if provided) via a ref so the subscription never restarts
 * even when the callback closes over rapidly-changing state.
 *
 * Also returns the latest coords as state (null before first fix).
 */
export function useLocation(
    onUpdate?: (coords: LocationCoords) => void | Promise<void>,
): LocationCoords | null {
    const [coords, setCoords] = useState<LocationCoords | null>(null);
    const onUpdateRef = useRef(onUpdate);
    const mountedRef = useRef(true);

    useEffect(() => { onUpdateRef.current = onUpdate; }, [onUpdate]);

    useEffect(() => {
        mountedRef.current = true;
        const unsubscribe = subscribeToLocation((c) => {
            if (!mountedRef.current) return;
            setCoords(c);
            onUpdateRef.current?.(c);
        });
        return () => {
            mountedRef.current = false;
            unsubscribe();
        };
    }, []);

    return coords;
}
