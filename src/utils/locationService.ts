import Geolocation from '@react-native-community/geolocation';
import { Platform, PermissionsAndroid } from 'react-native';
import notifee, { AndroidImportance } from '@notifee/react-native';
import { check, openSettings, PERMISSIONS, RESULTS } from 'react-native-permissions';

export type LocationCoords = {
    latitude: number;
    longitude: number;
    accuracy: number;
    speed: number | null;
};

type Subscriber = (coords: LocationCoords) => void;

let _watchId: number | null = null;
let _lastCoords: LocationCoords | null = null;
const _subscribers = new Map<symbol, Subscriber>();

const LOCATION_CHANNEL_ID = 'location_sharing';
const LOCATION_NOTIFICATION_ID = 'background_location_sharing';
let _foregroundServiceActive = false;

// Android requires foreground location to already be granted before background
// location can be requested, and the OS requires it as a separate follow-up
// prompt (a combined ask is rejected/ignored on Android 11+).
async function _requestAndroidLocationPermissions(): Promise<void> {
    try {
        const fine = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
        if (fine !== PermissionsAndroid.RESULTS.GRANTED) {
            console.warn('[LocationService] Foreground location permission denied');
            return;
        }
        const bg = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION);
        if (bg !== PermissionsAndroid.RESULTS.GRANTED) {
            console.warn('[LocationService] Background location permission denied — updates will stop when backgrounded');
        }
    } catch (e) {
        console.warn('[LocationService] Failed to request Android location permissions', e);
    }
}

// Keeps the OS from killing GPS updates while the app is backgrounded. Android
// requires a visible, persistent notification for the duration of a location
// foreground service — this is enforced by the platform, not a choice here.
async function _startAndroidForegroundService(): Promise<void> {
    if (_foregroundServiceActive) return;
    try {
        await notifee.createChannel({
            id: LOCATION_CHANNEL_ID,
            name: 'Location Sharing',
            importance: AndroidImportance.LOW,
        });
        await notifee.displayNotification({
            id: LOCATION_NOTIFICATION_ID,
            title: 'Sharing your location',
            body: 'Mantle is keeping your circle updated on your location for safety.',
            android: {
                channelId: LOCATION_CHANNEL_ID,
                asForegroundService: true,
                ongoing: true,
                importance: AndroidImportance.LOW,
                smallIcon: 'ic_launcher',
            },
        });
        _foregroundServiceActive = true;
    } catch (e) {
        console.warn('[LocationService] Failed to start foreground location service', e);
    }
}

async function _stopAndroidForegroundService(): Promise<void> {
    if (!_foregroundServiceActive) return;
    _foregroundServiceActive = false;
    try {
        await notifee.stopForegroundService();
    } catch { /* non-fatal */ }
}

function _startWatch(): void {
    if (_watchId !== null) return;

    if (Platform.OS === 'ios') {
        // Must be set before requestAuthorization() so iOS asks for "Always" rather
        // than "While Using" — background delivery relies on Always authorization,
        // enableBackgroundLocationUpdates, and the `location` UIBackgroundModes entry.
        Geolocation.setRNConfiguration({
            skipPermissionRequests: false,
            authorizationLevel: 'always',
            enableBackgroundLocationUpdates: true,
        });
        Geolocation.requestAuthorization();
    } else {
        _requestAndroidLocationPermissions().then(_startAndroidForegroundService);
    }

    _watchId = Geolocation.watchPosition(
        (pos) => {
            _lastCoords = {
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                accuracy: pos.coords.accuracy ?? 0,
                speed: pos.coords.speed ?? null,
            };
            _subscribers.forEach(cb => cb(_lastCoords!));
        },
        (err) => console.warn('[LocationService]', err.message),
        { enableHighAccuracy: true, distanceFilter: 10, interval: 4000, fastestInterval: 2000 },
    );
}

function _stopWatch(): void {
    if (_watchId === null) return;
    Geolocation.clearWatch(_watchId);
    _watchId = null;
    if (Platform.OS === 'android') _stopAndroidForegroundService();
}

/**
 * Subscribe to continuous GPS updates from the shared watcher.
 * The OS-level session starts on the first subscriber and stops when the
 * last one unsubscribes, so no screen independently drains the battery.
 * If a position is already known, `cb` is called immediately with it.
 * Returns an unsubscribe function to call on unmount.
 */
export function subscribeToLocation(cb: Subscriber): () => void {
    const key = Symbol();
    _subscribers.set(key, cb);
    _startWatch();
    if (_lastCoords) cb(_lastCoords);
    return () => {
        _subscribers.delete(key);
        if (_subscribers.size === 0) _stopWatch();
    };
}

/** Returns the most recent GPS fix, or null if none yet. */
export function getLastKnownLocation(): LocationCoords | null {
    return _lastCoords;
}

/**
 * Whether the OS is set to share location with this app at all times, rather
 * than only while it's in the foreground. Without this, live tracking stalls
 * as soon as the app is backgrounded (screen off, app-switched away, etc).
 */
export async function isAlwaysAllowLocation(): Promise<boolean> {
    try {
        if (Platform.OS === 'ios') {
            const result = await check(PERMISSIONS.IOS.LOCATION_ALWAYS);
            return result === RESULTS.GRANTED;
        }
        const result = await check(PERMISSIONS.ANDROID.ACCESS_BACKGROUND_LOCATION);
        // Pre-Android 10 has no separate background permission — foreground
        // access is effectively "always", so treat UNAVAILABLE as fine.
        return result === RESULTS.GRANTED || result === RESULTS.UNAVAILABLE;
    } catch (e) {
        console.warn('[LocationService] isAlwaysAllowLocation check failed', e);
        return true; // Fail open — don't nag if we can't tell.
    }
}

/** Deep-links into the OS Settings screen for this app. */
export async function openAppSettings(): Promise<void> {
    try {
        await openSettings();
    } catch (e) {
        console.warn('[LocationService] openSettings failed', e);
    }
}
