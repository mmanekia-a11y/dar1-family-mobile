/**
 * Health data source.
 *
 * Single seam for platform health data:
 *   - iOS:     Apple HealthKit via `react-native-health`
 *   - Android: Health Connect via `react-native-health-connect`
 *
 * Both platforms request read-only access to heart rate, steps, SpO₂, and
 * sleep. On permission denial, unavailability, or any error the function
 * falls back to MOCK_HEALTH so the UI always renders.
 *
 * `getHealthMetrics()` only ever reads a rolling ~24h window (today's steps,
 * last night's sleep, most-recent HR/SpO₂). It does not, by itself, pull in
 * whatever history HealthKit/Health Connect already had on the device before
 * the app was granted access — that's what `runHealthBackfillOnce` is for.
 */

import { Platform, NativeModules } from 'react-native'; // NativeModules needed to bypass react-native-health's stale module cache
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { HealthMetrics, HealthSource } from '../types';
import { computeWellbeingFull } from './wellbeing';
import { submitVitals, deleteMyVitalsHistory } from '../utils/vitalsApi';
import { logger } from '../utils/logger';

// ── Mock (fallback / simulator) ───────────────────────────────────────────────

const _bedtime = (() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    d.setHours(23, 40, 0, 0);
    return d.toISOString();
})();

const _wakeup = (() => {
    const d = new Date();
    d.setHours(7, 0, 0, 0);
    return d.toISOString();
})();

export const MOCK_HEALTH: HealthMetrics = {
    heartRateBpm:     72,
    steps:            3240,
    stepsGoal:        5000,
    sleepMinutes:     440,
    sleepDeepMinutes: 106,
    sleepRemMinutes:  110,
    sleepBedtime:     _bedtime,
    sleepWakeup:      _wakeup,
    spo2:             97,
    source:           'mock',
    lastSync:         new Date().toISOString(),
};

// ── Shared day-bucketing helpers (used by both platforms' history fetch) ──────

/** Samples where the user was actually asleep (not just in bed). */
const ASLEEP_STAGES = new Set(['ASLEEP', 'SLEEPING', 'DEEP', 'REM', 'CORE']);

/** Local calendar-day key, e.g. "2026-07-14". */
function localDateKey(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Which "night" a sleep sample belongs to — samples before 6pm are attributed to the previous night. */
function nightKeyFor(d: Date): string {
    const key = new Date(d);
    if (d.getHours() < 18) key.setDate(key.getDate() - 1);
    return localDateKey(key);
}

function pushBucket<K>(map: Map<K, number[]>, key: K, value: number): void {
    const arr = map.get(key);
    if (arr) arr.push(value); else map.set(key, [value]);
}

function avg(values: number[]): number {
    return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Sleep totals in milliseconds — converted to minutes at the point of use. */
interface NightBucket { total: number; deep: number; rem: number; bedtime?: string; wakeup?: string; }

/** Reduces raw HealthKit/Health Connect sleep-stage samples for one night into a NightBucket. */
function aggregateSleepSamples(results: { value: string; startDate: string; endDate: string }[] | undefined): NightBucket {
    const bucket: NightBucket = { total: 0, deep: 0, rem: 0 };
    let earliest: Date | null = null;
    let latest: Date | null = null;
    for (const s of results ?? []) {
        if (!ASLEEP_STAGES.has(s.value)) continue;
        const start = new Date(s.startDate);
        const end   = new Date(s.endDate);
        const ms    = end.getTime() - start.getTime();
        bucket.total += ms;
        if (s.value === 'DEEP') bucket.deep += ms;
        if (s.value === 'REM')  bucket.rem  += ms;
        if (!earliest || start < earliest) earliest = start;
        if (!latest   || end   > latest)   latest   = end;
    }
    if (earliest) bucket.bedtime = earliest.toISOString();
    if (latest)   bucket.wakeup  = latest.toISOString();
    return bucket;
}

/**
 * A HealthMetrics reading where individual fields may be absent — used for
 * backfilled/intraday entries, where "no sample found" must stay distinguishable
 * from a real reading. (The live path always has *something* to show on screen,
 * so it keeps HealthMetrics's plain required fields with sensible defaults.)
 */
export type PastHealthReading = Omit<HealthMetrics, 'heartRateBpm' | 'steps' | 'sleepMinutes' | 'spo2'> & {
    heartRateBpm?: number;
    steps?:        number;
    sleepMinutes?: number;
    spo2?:         number;
};

/** One day's aggregated metrics, produced by the history/backfill fetchers below. */
export interface DailyHealthSample {
    /** Local calendar date, "YYYY-MM-DD". */
    date: string;
    metrics: PastHealthReading;
}

/** One hour-of-today's aggregated metrics, produced by the intraday catch-up fetchers below. */
export interface HourlyHealthSample {
    /** Hour of day, local time, 0–23. */
    hour: number;
    metrics: PastHealthReading;
}

/** Sleep fields for one night, or all-undefined if nothing was actually recorded (a real 0 vs. "no idea" are indistinguishable from an empty bucket, so treat empty as unknown). */
function sleepFields(bucket: NightBucket | undefined): Pick<PastHealthReading, 'sleepMinutes' | 'sleepDeepMinutes' | 'sleepRemMinutes' | 'sleepBedtime' | 'sleepWakeup'> {
    if (!bucket || (bucket.total === 0 && !bucket.bedtime)) {
        return { sleepMinutes: undefined, sleepDeepMinutes: undefined, sleepRemMinutes: undefined, sleepBedtime: undefined, sleepWakeup: undefined };
    }
    return {
        sleepMinutes:     Math.round(bucket.total / 60_000),
        sleepDeepMinutes: bucket.deep > 0 ? Math.round(bucket.deep / 60_000) : undefined,
        sleepRemMinutes:  bucket.rem  > 0 ? Math.round(bucket.rem  / 60_000) : undefined,
        sleepBedtime:     bucket.bedtime,
        sleepWakeup:      bucket.wakeup,
    };
}

/** Turns per-day buckets into DailyHealthSample[] for yesterday back through `days` days ago. */
function buildDailySamples(
    days: number,
    now: Date,
    source: HealthSource,
    stepsByDay: Map<string, number>,
    hrByDay: Map<string, number[]>,
    spo2ByDay: Map<string, number[]>,
    sleepByNight: Map<string, NightBucket>,
): DailyHealthSample[] {
    const out: DailyHealthSample[] = [];
    for (let i = 1; i <= days; i++) {
        const day = new Date(now);
        day.setDate(day.getDate() - i);
        const key = localDateKey(day);

        const steps = stepsByDay.get(key);
        const hrs   = hrByDay.get(key);
        const spo2s = spo2ByDay.get(key);
        const sleep = sleepByNight.get(key);
        if (steps === undefined && !hrs?.length && !spo2s?.length && !sleep) continue; // no data that day

        out.push({
            date: key,
            metrics: {
                heartRateBpm: hrs?.length ? Math.round(avg(hrs)) : undefined,
                steps,
                stepsGoal:    5000,
                ...sleepFields(sleep),
                spo2:         spo2s?.length ? Math.round(avg(spo2s)) : undefined,
                source,
                lastSync:     day.toISOString(),
            },
        });
    }
    return out;
}

// ── iOS — Apple HealthKit ─────────────────────────────────────────────────────

// react-native-health caches NativeModules.AppleHealthKit at module load time (before the
// bridge registers it), so require('react-native-health') returns a stale { Constants } object.
// Access the native module directly at call time to get the live reference.
async function ensureIosInit(): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { Constants } = require('react-native-health');
    const AppleHealthKit = NativeModules.AppleHealthKit;
    if (!AppleHealthKit || typeof AppleHealthKit.initHealthKit !== 'function') {
        throw new Error('HealthKit native module not available — rebuild the native binary after pod install');
    }

    const perms = {
        permissions: {
            read: [
                Constants.Permissions.HeartRate,
                Constants.Permissions.StepCount,
                Constants.Permissions.OxygenSaturation,
                Constants.Permissions.SleepAnalysis,
            ],
            write: [] as string[],
        },
    };
    await new Promise<void>((resolve, reject) => {
        AppleHealthKit.initHealthKit(perms, (err: string | null) => {
            if (err) reject(new Error(err));
            else resolve();
        });
    });

    return AppleHealthKit;
}

async function getIosHealthMetrics(): Promise<HealthMetrics> {
    const AppleHealthKit = await ensureIosInit();

    const now = new Date();
    const since24h     = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const startOfDay   = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sleepWinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 20, 0);

    const [heartRateBpm, steps, spo2, sleep] = await Promise.all([

        // Most-recent heart rate
        new Promise<number>(resolve => {
            AppleHealthKit.getHeartRateSamples(
                { startDate: since24h.toISOString(), limit: 1, ascending: false },
                (_: any, results: any[]) =>
                    resolve(results?.[0]?.value ? Math.round(results[0].value) : 72),
            );
        }),

        // Steps today
        new Promise<number>(resolve => {
            AppleHealthKit.getStepCount(
                { startDate: startOfDay.toISOString(), date: now.toISOString() },
                (_: any, result: any) =>
                    resolve(result?.value ? Math.round(result.value) : 0),
            );
        }),

        // SpO₂ — HealthKit stores as fraction (0-1); normalize defensively in case it comes through as percentage
        new Promise<number>(resolve => {
            AppleHealthKit.getOxygenSaturationSamples(
                { startDate: since24h.toISOString(), limit: 1, ascending: false },
                (_: any, results: any[]) => {
                    const v = results?.[0]?.value;
                    resolve(v != null ? (v <= 1 ? Math.round(v * 100) : Math.round(v)) : 97);
                },
            );
        }),

        // Sleep breakdown from last night's window
        new Promise<NightBucket>(resolve => {
            AppleHealthKit.getSleepSamples(
                { startDate: sleepWinStart.toISOString(), endDate: now.toISOString() },
                (_: any, results: any[]) => resolve(aggregateSleepSamples(results)),
            );
        }),
    ]);

    return {
        heartRateBpm,
        steps,
        stepsGoal:        5000,
        sleepMinutes:     Math.round(sleep.total / 60_000),
        sleepDeepMinutes: sleep.deep > 0 ? Math.round(sleep.deep / 60_000) : undefined,
        sleepRemMinutes:  sleep.rem  > 0 ? Math.round(sleep.rem  / 60_000) : undefined,
        sleepBedtime:     sleep.bedtime,
        sleepWakeup:      sleep.wakeup,
        spo2,
        source:           'apple_health',
        lastSync:         new Date().toISOString(),
    };
}

/**
 * Per-day aggregates for the `days` prior to today (today is covered by the live
 * getIosHealthMetrics() path, so it's excluded here). Days HealthKit has no data
 * for at all are omitted rather than padded with defaults.
 */
async function getIosHealthHistory(days: number): Promise<DailyHealthSample[]> {
    const AppleHealthKit = await ensureIosInit();

    const now         = new Date();
    const rangeStart  = new Date(now); rangeStart.setDate(rangeStart.getDate() - days);
    const sleepWinStart = new Date(rangeStart); sleepWinStart.setDate(sleepWinStart.getDate() - 1); sleepWinStart.setHours(20, 0, 0, 0);

    const [stepDays, hrSamples, spo2Samples, sleepSamples] = await Promise.all([
        new Promise<any[]>(resolve => {
            AppleHealthKit.getDailyStepCountSamples(
                { startDate: rangeStart.toISOString(), endDate: now.toISOString() },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getHeartRateSamples(
                { startDate: rangeStart.toISOString(), endDate: now.toISOString(), ascending: true },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getOxygenSaturationSamples(
                { startDate: rangeStart.toISOString(), endDate: now.toISOString(), ascending: true },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getSleepSamples(
                { startDate: sleepWinStart.toISOString(), endDate: now.toISOString() },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
    ]);

    // getDailyStepCountSamples, despite its name, actually buckets by `period` minutes
    // (default 60 → hourly), not one sample per calendar day — sum same-day buckets
    // rather than assuming a single entry per day.
    const stepsByDay = new Map<string, number>();
    for (const s of stepDays) {
        const key = localDateKey(new Date(s.startDate));
        stepsByDay.set(key, (stepsByDay.get(key) ?? 0) + Math.round(s.value ?? 0));
    }

    const hrByDay = new Map<string, number[]>();
    for (const s of hrSamples) pushBucket(hrByDay, localDateKey(new Date(s.startDate)), s.value);

    const spo2ByDay = new Map<string, number[]>();
    for (const s of spo2Samples) {
        const v = s.value <= 1 ? s.value * 100 : s.value;
        pushBucket(spo2ByDay, localDateKey(new Date(s.startDate)), v);
    }

    const sleepByNight = new Map<string, NightBucket>();
    for (const s of sleepSamples) {
        if (!ASLEEP_STAGES.has(s.value)) continue;
        const start  = new Date(s.startDate);
        const end    = new Date(s.endDate);
        const ms     = end.getTime() - start.getTime();
        const key    = nightKeyFor(start);
        const bucket = sleepByNight.get(key) ?? { total: 0, deep: 0, rem: 0 };
        bucket.total += ms;
        if (s.value === 'DEEP') bucket.deep += ms;
        if (s.value === 'REM')  bucket.rem  += ms;
        if (!bucket.bedtime || start < new Date(bucket.bedtime)) bucket.bedtime = start.toISOString();
        if (!bucket.wakeup  || end   > new Date(bucket.wakeup))  bucket.wakeup  = end.toISOString();
        sleepByNight.set(key, bucket);
    }

    return buildDailySamples(days, now, 'apple_health', stepsByDay, hrByDay, spo2ByDay, sleepByNight);
}

/**
 * Hourly snapshots for today, from local midnight up to (but excluding) the
 * current in-progress hour — that hour is owned by the live getIosHealthMetrics()
 * call. Lets the app "catch up" a day's worth of chart history the first time
 * it's opened partway through the day, instead of vitals only starting from
 * whichever hour the app happened to first open.
 */
async function getIosIntradayHistory(): Promise<HourlyHealthSample[]> {
    const AppleHealthKit = await ensureIosInit();

    const now          = new Date();
    const startOfDay   = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const currentHour  = now.getHours();
    const sleepWinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 20, 0);

    // Fetch the whole day's HR/SpO₂/steps once and bucket each by the actual hour it happened
    // in — not "most recent/cumulative as of hour X". For HR/SpO₂ that "as of" approach either
    // carries a stale reading forward across many hours (too loose a lookback) or drops real
    // morning data outside an arbitrary window (too tight). For steps, getStepCount's `date`
    // option selects a whole calendar day (ignoring `startDate` entirely) — there's no way to
    // ask it for "steps up to a specific time", so every hour in a per-hour loop returned the
    // exact same full-day total. getDailyStepCountSamples, despite its name, buckets by `period`
    // minutes (default 60 = hourly) and gives each bucket's own count — exactly the per-hour
    // amounts (not a running total) that Apple Health's own chart shows.
    const [sleep, hrSamples, spo2Samples, stepBuckets] = await Promise.all([
        new Promise<NightBucket>(resolve => {
            AppleHealthKit.getSleepSamples(
                { startDate: sleepWinStart.toISOString(), endDate: now.toISOString() },
                (_: any, results: any[]) => resolve(aggregateSleepSamples(results)),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getHeartRateSamples(
                { startDate: startOfDay.toISOString(), endDate: now.toISOString(), ascending: true },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getOxygenSaturationSamples(
                { startDate: startOfDay.toISOString(), endDate: now.toISOString(), ascending: true },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
        new Promise<any[]>(resolve => {
            AppleHealthKit.getDailyStepCountSamples(
                { startDate: startOfDay.toISOString(), endDate: now.toISOString() },
                (_: any, results: any[]) => resolve(results ?? []),
            );
        }),
    ]);

    const hrByHour = new Map<number, number[]>();
    for (const s of hrSamples) pushBucket(hrByHour, new Date(s.startDate).getHours(), s.value);

    const spo2ByHour = new Map<number, number[]>();
    for (const s of spo2Samples) {
        const v = s.value <= 1 ? s.value * 100 : s.value;
        pushBucket(spo2ByHour, new Date(s.startDate).getHours(), v);
    }

    const stepsByHour = new Map<number, number>();
    for (const s of stepBuckets) {
        const h = new Date(s.startDate).getHours();
        stepsByHour.set(h, (stepsByHour.get(h) ?? 0) + Math.round(s.value ?? 0));
    }

    const out: HourlyHealthSample[] = [];
    for (let h = 0; h < currentHour; h++) {
        const hourEnd = new Date(startOfDay); hourEnd.setHours(h + 1, 0, 0, 0);

        const steps = stepsByHour.get(h);
        const hrs   = hrByHour.get(h);
        const spo2s = spo2ByHour.get(h);
        if (steps === undefined && !hrs?.length && !spo2s?.length) continue; // nothing recorded this hour

        out.push({
            hour: h,
            metrics: {
                heartRateBpm: hrs?.length ? Math.round(avg(hrs)) : undefined,
                steps,
                stepsGoal:    5000,
                ...sleepFields(sleep),
                spo2:         spo2s?.length ? Math.round(avg(spo2s)) : undefined,
                source:       'apple_health',
                lastSync:     hourEnd.toISOString(),
            },
        });
    }
    return out;
}

// ── Android — Health Connect ──────────────────────────────────────────────────

// Sleep stage constants from Health Connect (SleepSessionRecord.STAGE_TYPE_*)
const HC_STAGE_DEEP = 5;
const HC_STAGE_REM  = 6;

async function ensureAndroidInit(): Promise<any> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const HC = require('react-native-health-connect');

    const available = await HC.initialize();
    if (!available) throw new Error('Health Connect not available on this device');

    await HC.requestPermission([
        { accessType: 'read', recordType: 'HeartRate' },
        { accessType: 'read', recordType: 'Steps' },
        { accessType: 'read', recordType: 'OxygenSaturation' },
        { accessType: 'read', recordType: 'SleepSession' },
    ]);

    return HC;
}

async function getAndroidHealthMetrics(): Promise<HealthMetrics> {
    const HC = await ensureAndroidInit();

    const now          = new Date();
    const since24h     = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const startOfDay   = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const sleepWinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 20, 0);

    const [hrRes, stepsRes, spo2Res, sleepRes] = await Promise.all([
        HC.readRecords('HeartRate', {
            timeRangeFilter: { operator: 'between', startTime: since24h.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('Steps', {
            timeRangeFilter: { operator: 'between', startTime: startOfDay.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('OxygenSaturation', {
            timeRangeFilter: { operator: 'between', startTime: since24h.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('SleepSession', {
            timeRangeFilter: { operator: 'between', startTime: sleepWinStart.toISOString(), endTime: now.toISOString() },
        }),
    ]);

    // Heart rate: latest sample across all records
    const allHrSamples: any[] = (hrRes.records ?? []).flatMap((r: any) => r.samples ?? []);
    const heartRateBpm = allHrSamples.length
        ? Math.round(allHrSamples[allHrSamples.length - 1].beatsPerMinute)
        : 72;

    // Steps: sum all records for the day
    const steps = (stepsRes.records ?? []).reduce((s: number, r: any) => s + (r.count ?? 0), 0);

    // SpO₂: Health Connect stores as a fraction (0-1); normalize defensively
    const spo2Records: any[] = spo2Res.records ?? [];
    const rawSpo2: number | undefined = spo2Records.length
        ? spo2Records[spo2Records.length - 1].percentage
        : undefined;
    const spo2 = rawSpo2 != null
        ? (rawSpo2 <= 1 ? Math.round(rawSpo2 * 100) : Math.round(rawSpo2))
        : 97;

    // Sleep: use the most recent session
    const sessions: any[] = sleepRes.records ?? [];
    let sleepMinutes = 0;
    let sleepDeepMinutes: number | undefined;
    let sleepRemMinutes: number | undefined;
    let sleepBedtime: string | undefined;
    let sleepWakeup: string | undefined;

    if (sessions.length) {
        const session = sessions[sessions.length - 1];
        const sessionStart = new Date(session.startTime);
        const sessionEnd   = new Date(session.endTime);
        sleepMinutes = Math.round((sessionEnd.getTime() - sessionStart.getTime()) / 60_000);
        sleepBedtime = session.startTime;
        sleepWakeup  = session.endTime;

        const stages: any[] = session.stages ?? [];
        if (stages.length > 0) {
            let deepMs = 0, remMs = 0;
            for (const stage of stages) {
                const ms = new Date(stage.endTime).getTime() - new Date(stage.startTime).getTime();
                if (stage.stage === HC_STAGE_DEEP) deepMs += ms;
                if (stage.stage === HC_STAGE_REM)  remMs  += ms;
            }
            if (deepMs > 0) sleepDeepMinutes = Math.round(deepMs / 60_000);
            if (remMs  > 0) sleepRemMinutes  = Math.round(remMs  / 60_000);
        }
    }

    return {
        heartRateBpm,
        steps,
        stepsGoal:        5000,
        sleepMinutes,
        sleepDeepMinutes,
        sleepRemMinutes,
        sleepBedtime,
        sleepWakeup,
        spo2,
        source:           'health_connect',
        lastSync:         new Date().toISOString(),
    };
}

/**
 * Per-day aggregates for the `days` prior to today (today is covered by the live
 * getAndroidHealthMetrics() path, so it's excluded here). Days Health Connect has
 * no data for at all are omitted rather than padded with defaults.
 */
async function getAndroidHealthHistory(days: number): Promise<DailyHealthSample[]> {
    const HC = await ensureAndroidInit();

    const now           = new Date();
    const rangeStart    = new Date(now); rangeStart.setDate(rangeStart.getDate() - days);
    const sleepWinStart = new Date(rangeStart); sleepWinStart.setDate(sleepWinStart.getDate() - 1); sleepWinStart.setHours(20, 0, 0, 0);

    const [hrRes, stepsRes, spo2Res, sleepRes] = await Promise.all([
        HC.readRecords('HeartRate', {
            timeRangeFilter: { operator: 'between', startTime: rangeStart.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('Steps', {
            timeRangeFilter: { operator: 'between', startTime: rangeStart.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('OxygenSaturation', {
            timeRangeFilter: { operator: 'between', startTime: rangeStart.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('SleepSession', {
            timeRangeFilter: { operator: 'between', startTime: sleepWinStart.toISOString(), endTime: now.toISOString() },
        }),
    ]);

    const hrByDay = new Map<string, number[]>();
    for (const r of hrRes.records ?? []) {
        for (const s of r.samples ?? []) pushBucket(hrByDay, localDateKey(new Date(s.time)), s.beatsPerMinute);
    }

    const stepsByDay = new Map<string, number>();
    for (const r of stepsRes.records ?? []) {
        const key = localDateKey(new Date(r.startTime));
        stepsByDay.set(key, (stepsByDay.get(key) ?? 0) + (r.count ?? 0));
    }

    const spo2ByDay = new Map<string, number[]>();
    for (const r of spo2Res.records ?? []) {
        const v = r.percentage <= 1 ? r.percentage * 100 : r.percentage;
        pushBucket(spo2ByDay, localDateKey(new Date(r.time)), v);
    }

    const sleepByNight = new Map<string, NightBucket>();
    for (const session of sleepRes.records ?? []) {
        const start  = new Date(session.startTime);
        const end    = new Date(session.endTime);
        const key    = nightKeyFor(start);
        const bucket = sleepByNight.get(key) ?? { total: 0, deep: 0, rem: 0 };
        bucket.total += end.getTime() - start.getTime();
        for (const stage of session.stages ?? []) {
            const ms = new Date(stage.endTime).getTime() - new Date(stage.startTime).getTime();
            if (stage.stage === HC_STAGE_DEEP) bucket.deep += ms;
            if (stage.stage === HC_STAGE_REM)  bucket.rem  += ms;
        }
        if (!bucket.bedtime || start < new Date(bucket.bedtime)) bucket.bedtime = session.startTime;
        if (!bucket.wakeup  || end   > new Date(bucket.wakeup))  bucket.wakeup  = session.endTime;
        sleepByNight.set(key, bucket);
    }

    return buildDailySamples(days, now, 'health_connect', stepsByDay, hrByDay, spo2ByDay, sleepByNight);
}

/** Reduces a set of Health Connect sleep sessions (typically just last night's) into one NightBucket. */
function reduceSleepSessions(sessions: any[]): NightBucket {
    const bucket: NightBucket = { total: 0, deep: 0, rem: 0 };
    let earliest: Date | null = null;
    let latest: Date | null = null;
    for (const session of sessions) {
        const start = new Date(session.startTime);
        const end   = new Date(session.endTime);
        bucket.total += end.getTime() - start.getTime();
        for (const stage of session.stages ?? []) {
            const ms = new Date(stage.endTime).getTime() - new Date(stage.startTime).getTime();
            if (stage.stage === HC_STAGE_DEEP) bucket.deep += ms;
            if (stage.stage === HC_STAGE_REM)  bucket.rem  += ms;
        }
        if (!earliest || start < earliest) earliest = start;
        if (!latest   || end   > latest)   latest   = end;
    }
    if (earliest) bucket.bedtime = earliest.toISOString();
    if (latest)   bucket.wakeup  = latest.toISOString();
    return bucket;
}

/**
 * Hourly snapshots for today, from local midnight up to (but excluding) the
 * current in-progress hour — that hour is owned by the live getAndroidHealthMetrics()
 * call. Lets the app "catch up" a day's worth of chart history the first time
 * it's opened partway through the day, instead of vitals only starting from
 * whichever hour the app happened to first open.
 */
async function getAndroidIntradayHistory(): Promise<HourlyHealthSample[]> {
    const HC = await ensureAndroidInit();

    const now           = new Date();
    const startOfDay    = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const currentHour   = now.getHours();
    const sleepWinStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 20, 0);

    // Fetch the whole day's HR/SpO₂/steps once and bucket each by the actual hour it happened
    // in — not "most recent/cumulative as of hour X". For HR/SpO₂ that "as of" approach either
    // carries a stale reading forward across many hours (too loose a lookback) or drops real
    // morning data outside an arbitrary window (too tight). Steps records could be queried as a
    // genuine cumulative-since-midnight sum per hour (Health Connect's timeRangeFilter actually
    // respects that), but that shows the same repeated running total on every bar instead of the
    // per-hour amounts Apple Health's/Health Connect's own charts show — so these get bucketed
    // by actual record time and summed per hour too, same as HR/SpO₂.
    const [sleepRes, hrRes, spo2Res, stepsRes] = await Promise.all([
        HC.readRecords('SleepSession', {
            timeRangeFilter: { operator: 'between', startTime: sleepWinStart.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('HeartRate', {
            timeRangeFilter: { operator: 'between', startTime: startOfDay.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('OxygenSaturation', {
            timeRangeFilter: { operator: 'between', startTime: startOfDay.toISOString(), endTime: now.toISOString() },
        }),
        HC.readRecords('Steps', {
            timeRangeFilter: { operator: 'between', startTime: startOfDay.toISOString(), endTime: now.toISOString() },
        }),
    ]);
    const sleep = reduceSleepSessions(sleepRes.records ?? []);

    const hrByHour = new Map<number, number[]>();
    for (const r of hrRes.records ?? []) {
        for (const s of r.samples ?? []) pushBucket(hrByHour, new Date(s.time).getHours(), s.beatsPerMinute);
    }

    const spo2ByHour = new Map<number, number[]>();
    for (const r of spo2Res.records ?? []) {
        const v = r.percentage <= 1 ? r.percentage * 100 : r.percentage;
        pushBucket(spo2ByHour, new Date(r.time).getHours(), v);
    }

    const stepsByHour = new Map<number, number>();
    for (const r of stepsRes.records ?? []) {
        const h = new Date(r.startTime).getHours();
        stepsByHour.set(h, (stepsByHour.get(h) ?? 0) + (r.count ?? 0));
    }

    const out: HourlyHealthSample[] = [];
    for (let h = 0; h < currentHour; h++) {
        const hourEnd = new Date(startOfDay); hourEnd.setHours(h + 1, 0, 0, 0);

        const steps = stepsByHour.get(h);
        const hrs   = hrByHour.get(h);
        const spo2s = spo2ByHour.get(h);
        if (steps === undefined && !hrs?.length && !spo2s?.length) continue; // nothing recorded this hour

        out.push({
            hour: h,
            metrics: {
                heartRateBpm: hrs?.length ? Math.round(avg(hrs)) : undefined,
                steps,
                stepsGoal:    5000,
                ...sleepFields(sleep),
                spo2:         spo2s?.length ? Math.round(avg(spo2s)) : undefined,
                source:       'health_connect',
                lastSync:     hourEnd.toISOString(),
            },
        });
    }
    return out;
}

// ── Public API ────────────────────────────────────────────────────────────────

export async function getHealthMetrics(): Promise<HealthMetrics> {
    try {
        if (Platform.OS === 'ios') {
            const metrics = await getIosHealthMetrics();
            runHealthBackfillOnce().catch(() => {});
            runIntradayCatchUpOnce().catch(() => {});
            return metrics;
        }
        if (Platform.OS === 'android') {
            const metrics = await getAndroidHealthMetrics();
            runHealthBackfillOnce().catch(() => {});
            runIntradayCatchUpOnce().catch(() => {});
            return metrics;
        }
    } catch (e) {
        console.warn('[healthData] falling back to mock:', e);
    }
    return MOCK_HEALTH;
}

/** Per-day aggregates for the days before today. Throws if the platform source is unavailable. */
async function getHealthHistory(days: number): Promise<DailyHealthSample[]> {
    if (Platform.OS === 'ios')     return getIosHealthHistory(days);
    if (Platform.OS === 'android') return getAndroidHealthHistory(days);
    throw new Error(`No health history source for platform ${Platform.OS}`);
}

/** Builds and submits one vitals snapshot from a past (not "live") HealthMetrics reading. */
async function submitHistoricalSnapshot(metrics: PastHealthReading): Promise<void> {
    const wb = computeWellbeingFull([], metrics, null); // no routine/device data for past days/hours
    await submitVitals({
        recorded_at: metrics.lastSync,
        source:      metrics.source,
        vitals: {
            heart_rate_bpm:     metrics.heartRateBpm,
            spo2_pct:           metrics.spo2,
            steps:              metrics.steps,
            steps_goal:         metrics.stepsGoal,
            sleep_minutes:      metrics.sleepMinutes,
            sleep_deep_minutes: metrics.sleepDeepMinutes,
            sleep_rem_minutes:  metrics.sleepRemMinutes,
            sleep_bedtime:      metrics.sleepBedtime,
            sleep_wakeup:       metrics.sleepWakeup,
        },
        wellbeing: {
            score:             wb.score,
            band:              wb.band,
            routine_completed: wb.completed,
            routine_total:     wb.total,
            breakdown: {
                routine_pct:     wb.breakdown?.routineAdherence ?? 0,
                heart_rate_risk: wb.breakdown?.heartRateRisk    ?? 0,
                activity_risk:   wb.breakdown?.activityRisk    ?? 0,
                battery_risk:    wb.breakdown?.batteryRisk     ?? 0,
                network_risk:    wb.breakdown?.networkRisk     ?? 0,
                condition_base:  wb.breakdown?.conditionBase   ?? 0,
                acute_gate:      wb.breakdown?.acuteGate       ?? 1,
            },
        },
    });
}

// ── One-time contamination cleanup ──────────────────────────────────────────
//
// An earlier version of the backfill/intraday logic below defaulted missing
// heart-rate/SpO₂ readings to placeholder constants (72 bpm, 97%) instead of
// leaving them blank, and submitted those as real snapshots. Since the backfill
// and intraday guards below are "run once, ever" flags, simply fixing the bug
// doesn't reach data already sent to the server under the old logic. This wipes
// the caller's vitals history exactly once (DELETE /members/me/vitals — see
// BACKEND_VITALS_API_SPEC.md §5) and, only on success, resets the backfill/
// intraday guards so they repopulate cleanly from current logic.

// Bump the version suffix (_v1 → _v2) whenever a fixed correctness bug means previously
// *successfully* submitted data is wrong and needs a fresh delete-and-repopulate cycle —
// e.g. the getStepCount() misuse that made every hourly bar show the same full-day total.
// Skipped-hour bugs self-heal on their own (never marked "submitted"); wrong-but-submitted
// values don't, since the per-hour/per-day guards only skip hours already marked done.
const CLEANUP_DONE_KEY = '@mantle_vitals_cleanup_v2_done';

let cleanupInFlight: Promise<void> | null = null;

function runVitalsCleanupOnce(): Promise<void> {
    if (!cleanupInFlight) cleanupInFlight = doRunVitalsCleanupOnce().finally(() => { cleanupInFlight = null; });
    return cleanupInFlight;
}

async function doRunVitalsCleanupOnce(): Promise<void> {
    try {
        if ((await AsyncStorage.getItem(CLEANUP_DONE_KEY)) === 'true') return;
    } catch {
        return; // storage unavailable — skip rather than risk retrying every launch
    }

    try {
        const { deleted_count } = await deleteMyVitalsHistory();
        logger.info(`[healthData] vitals cleanup: deleted ${deleted_count} contaminated snapshot(s)`);
        // Deletion succeeded — let backfill/intraday repopulate from a clean slate.
        await AsyncStorage.multiRemove([BACKFILL_DONE_KEY, BACKFILL_SUBMITTED_KEY, INTRADAY_PROGRESS_KEY]);
        await AsyncStorage.setItem(CLEANUP_DONE_KEY, 'true');
    } catch (e) {
        // Leave CLEANUP_DONE_KEY unset so this retries on a future launch if it failed transiently.
        logger.warn('[healthData] vitals cleanup deferred:', e);
    }
}

// ── One-time historical backfill ────────────────────────────────────────────
//
// getHealthMetrics() only ever reads a rolling ~24h window. The first time it
// succeeds against a real HealthKit/Health Connect source, this pulls whatever
// history the OS already had on the device (e.g. from before the app was
// installed or granted access) and submits it as past vitals snapshots, so the
// server's vitals history isn't just a flat gap up until "now".

const BACKFILL_DONE_KEY      = '@mantle_health_backfill_done_v1';
const BACKFILL_SUBMITTED_KEY = '@mantle_health_backfill_submitted_v1';
const BACKFILL_DAYS          = 14;

let backfillInFlight: Promise<void> | null = null;

export function runHealthBackfillOnce(): Promise<void> {
    if (!backfillInFlight) backfillInFlight = doRunHealthBackfillOnce().finally(() => { backfillInFlight = null; });
    return backfillInFlight;
}

async function doRunHealthBackfillOnce(): Promise<void> {
    await runVitalsCleanupOnce();

    try {
        if ((await AsyncStorage.getItem(BACKFILL_DONE_KEY)) === 'true') return;
    } catch {
        return; // storage unavailable — skip rather than risk retrying every launch
    }

    let submitted: Set<string>;
    try {
        const raw = await AsyncStorage.getItem(BACKFILL_SUBMITTED_KEY);
        submitted = new Set<string>(raw ? JSON.parse(raw) : []);
    } catch {
        submitted = new Set();
    }

    try {
        const daily = await getHealthHistory(BACKFILL_DAYS);
        for (const { date, metrics } of daily) {
            if (submitted.has(date)) continue; // already sent on a previous, partially-failed run

            await submitHistoricalSnapshot(metrics);

            submitted.add(date);
            await AsyncStorage.setItem(BACKFILL_SUBMITTED_KEY, JSON.stringify([...submitted]));
        }

        await AsyncStorage.setItem(BACKFILL_DONE_KEY, 'true');
        await AsyncStorage.removeItem(BACKFILL_SUBMITTED_KEY);
    } catch (e) {
        // Permission not yet granted, native module unavailable, or a submit failed mid-run —
        // leave BACKFILL_DONE_KEY unset so the next successful getHealthMetrics() call retries,
        // resuming from BACKFILL_SUBMITTED_KEY instead of resubmitting already-sent days.
        logger.warn('[healthData] historical backfill deferred:', e);
    }
}

// ── Intraday catch-up (today's elapsed hours) ───────────────────────────────
//
// The live getHealthMetrics() + syncVitals() path only starts submitting
// snapshots for today from whenever the app first opens — open it for the
// first time at 4pm and the vitals history (and hourly charts built from it)
// has nothing before 4pm, even though HealthKit/Health Connect already has
// this morning's steps/HR/SpO₂. This fills in every elapsed hour of today
// that hasn't been submitted yet, each time getHealthMetrics() runs.

const INTRADAY_PROGRESS_KEY = '@mantle_health_intraday_progress_v1';

interface IntradayProgress { date: string; hours: number[]; }

let intradayInFlight: Promise<void> | null = null;

export function runIntradayCatchUpOnce(): Promise<void> {
    if (!intradayInFlight) intradayInFlight = doRunIntradayCatchUp().finally(() => { intradayInFlight = null; });
    return intradayInFlight;
}

async function doRunIntradayCatchUp(): Promise<void> {
    await runVitalsCleanupOnce();

    const today = localDateKey(new Date());

    let progress: IntradayProgress = { date: today, hours: [] };
    try {
        const raw = await AsyncStorage.getItem(INTRADAY_PROGRESS_KEY);
        const stored: IntradayProgress | null = raw ? JSON.parse(raw) : null;
        if (stored?.date === today) progress = stored; // stale (yesterday's) progress just resets for free
    } catch { /* fall through with empty progress — worst case a few hours resubmit */ }

    try {
        const hourly = Platform.OS === 'ios'     ? await getIosIntradayHistory()
                     : Platform.OS === 'android' ? await getAndroidIntradayHistory()
                     : [];
        for (const { hour, metrics } of hourly) {
            if (progress.hours.includes(hour)) continue; // already sent earlier today

            await submitHistoricalSnapshot(metrics);

            progress = { date: today, hours: [...progress.hours, hour] };
            await AsyncStorage.setItem(INTRADAY_PROGRESS_KEY, JSON.stringify(progress));
        }
    } catch (e) {
        logger.warn('[healthData] intraday catch-up deferred:', e);
    }
}

/** Friendly name for the platform health app. */
export function healthSourceLabel(source: HealthSource): string {
    if (source === 'apple_health')    return 'Apple Health';
    if (source === 'health_connect')  return 'Health Connect';
    return Platform.OS === 'ios' ? 'Apple Health' : 'Health Connect';
}

/** "just now", "3m ago", "2h ago" */
export function formatSyncAgo(isoStr: string): string {
    const diffMs = Date.now() - new Date(isoStr).getTime();
    if (diffMs < 60_000)   return 'just now';
    if (diffMs < 3_600_000) return `${Math.round(diffMs / 60_000)}m ago`;
    return `${Math.round(diffMs / 3_600_000)}h ago`;
}

/** "440" → "7h 20m" */
export function formatSleep(mins: number): string {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** ISO timestamp → "11:40 PM" in device local time */
export function formatTimeFromISO(isoStr: string | undefined): string {
    if (!isoStr) return '—';
    return new Date(isoStr).toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
    });
}
