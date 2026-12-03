import { TZDate } from "@date-fns/tz";
import { localDateTime, localDateTimeCandidates } from "./intervals";

/**
 * Normalization for AI-transcribed paper sheet values.
 *
 * The model returns times as loose strings ("9", "9am", "9:00 AM") and never
 * as timestamps: it has no reliable notion of the event's date or timezone.
 * The server composes real instants here from the resolved slot window in the
 * project's timezone. The reviewer resolves missing or ambiguous times.
 */

const TIME_PATTERN =
  /^\s*([0-9]{1,2})(?:[:.]?([0-9]{2}))?\s*(am|pm|a\.m\.|p\.m\.|a|p)?\s*$/i;

/** "9" | "9am" | "9:30 PM" | "0930" -> "HH:MM" (24h), or null when unreadable. */
export function normalizeTimeString(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (value.length === 0) return null;

  const match = TIME_PATTERN.exec(value);
  if (!match) return null;

  let hours = Number(match[1]);
  const minutes = match[2] === undefined ? 0 : Number(match[2]);
  const meridiem = match[3]?.toLowerCase().replace(/\./g, "");

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes > 59) {
    return null;
  }

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    const isPm = meridiem.startsWith("p");
    if (isPm) {
      hours = hours === 12 ? 12 : hours + 12;
    } else {
      hours = hours === 12 ? 0 : hours;
    }
  } else if (hours > 23) {
    return null;
  }

  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export interface SlotWindow {
  /** Epoch ms, from getAttendanceScheduleWindow. */
  startsAt: number;
  endsAt: number;
}

export interface ResolvedRowWindow {
  checkInMs: number;
  checkOutMs: number;
}

/**
 * Compose a wall-clock "HH:MM" on the slot's local calendar date into an
 * epoch instant in the project timezone.
 */
export function composeSlotInstant(
  window: SlotWindow,
  timezone: string,
  time: string,
): number | null {
  const normalized = normalizeTimeString(time);
  if (!normalized) return null;
  const [hours, minutes] = normalized.split(":").map(Number);

  try {
    const slotStart = new TZDate(window.startsAt, timezone);
    return new TZDate(
      slotStart.getFullYear(),
      slotStart.getMonth(),
      slotStart.getDate(),
      hours,
      minutes,
      0,
      timezone,
    ).getTime();
  } catch {
    return null;
  }
}

/** Preserve written times. Missing values and overnight dates require review. */
export function resolveRowWindow(options: {
  window: SlotWindow;
  timezone: string;
  timeIn: string | null;
  timeOut: string | null;
}): ResolvedRowWindow | null {
  const { window, timezone, timeIn, timeOut } = options;
  if (!timeIn || !timeOut) return null;
  const checkInMs = composeSlotInstant(window, timezone, timeIn);
  const checkOutMs = composeSlotInstant(window, timezone, timeOut);
  if (checkInMs === null || checkOutMs === null || checkOutMs <= checkInMs)
    return null;
  return { checkInMs, checkOutMs };
}

/** A bare 1..12 clock hour has no AM/PM evidence and stays unresolved. */
export function transcribedTimeInstant(
  window: SlotWindow,
  timezone: string,
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const normalized = normalizeTimeString(raw);
  if (!normalized) return null;
  const hours = Number(normalized.slice(0, 2));
  if (
    hours >= 1 &&
    hours <= 12 &&
    !/[ap]/i.test(raw) &&
    !/^0\d[:.]|^\d{4}$/.test(raw.trim())
  )
    return null;
  const day = localDateTime(
    new Date(window.startsAt).toISOString(),
    timezone,
  ).slice(0, 10);
  const candidates = localDateTimeCandidates(`${day}T${normalized}`, timezone);
  return candidates.length === 1 ? candidates[0] : null;
}

/** How far outside the session a bare clock time may still be placed. */
const MERIDIEM_EARLY_MARGIN_MS = 2 * 60 * 60 * 1000;
const MERIDIEM_LATE_MARGIN_MS = 3 * 60 * 60 * 1000;

interface TimeCandidates {
  instants: number[];
  /** The writer gave AM/PM or used a 24-hour form. */
  explicit: boolean;
}

function transcribedTimeCandidates(
  window: SlotWindow,
  timezone: string,
  raw: string | null | undefined,
): TimeCandidates | null {
  if (!raw) return null;
  const normalized = normalizeTimeString(raw);
  if (!normalized) return null;
  const hours = Number(normalized.slice(0, 2));
  const minutes = normalized.slice(3);
  const bare =
    hours >= 1 &&
    hours <= 12 &&
    !/[ap]/i.test(raw) &&
    !/^0\d[:.]|^\d{4}$/.test(raw.trim());
  const earliest = window.startsAt - MERIDIEM_EARLY_MARGIN_MS;
  const latest = window.endsAt + MERIDIEM_LATE_MARGIN_MS;
  const localDay = (instant: number) =>
    localDateTime(new Date(instant).toISOString(), timezone).slice(0, 10);
  const sessionDays = new Set([
    localDay(window.startsAt),
    localDay(window.endsAt),
  ]);
  const days = new Set([...sessionDays, localDay(earliest), localDay(latest)]);
  const clockHours = bare ? [hours % 12, (hours % 12) + 12] : [hours];
  const nearby: number[] = [];
  const written: number[] = [];
  for (const day of days) {
    for (const hour of clockHours) {
      const wallTime = `${day}T${String(hour).padStart(2, "0")}:${minutes}`;
      // Keep both occurrences of a repeated clock time in the comparison.
      for (const iso of localDateTimeCandidates(wallTime, timezone)) {
        const instant = Date.parse(iso);
        if (!bare && sessionDays.has(day)) written.push(instant);
        if (earliest <= instant && instant <= latest) nearby.push(instant);
      }
    }
  }
  return { instants: nearby.length ? nearby : written, explicit: !bare };
}

export interface TranscribedInterval {
  checkIn: string | null;
  checkOut: string | null;
  /** AM or PM was not written and was placed from the session's hours. */
  meridiemAssumed: boolean;
}

/**
 * Turn one written time pair into instants in the session's timezone.
 *
 * Most people write "9:05" on a sign-in sheet, not "9:05 AM". A bare clock
 * time is placed when the handwriting and session identify a unique reading.
 * Prefer visits inside the session, then consider early arrivals and late
 * departures. Keep every endpoint that agrees across the remaining readings.
 */
export function resolveTranscribedInterval(
  window: SlotWindow,
  timezone: string,
  rawIn: string | null | undefined,
  rawOut: string | null | undefined,
): TranscribedInterval {
  const arrive = transcribedTimeCandidates(window, timezone, rawIn);
  const leave = transcribedTimeCandidates(window, timezone, rawOut);
  let arrivals = arrive?.instants ?? [];
  let departures = leave?.instants ?? [];
  const inside = (instant: number) =>
    window.startsAt <= instant && instant <= window.endsAt;
  if (arrivals.length > 0 && departures.length > 0) {
    const ordered = arrivals.flatMap((start) =>
      departures.filter((end) => end > start).map((end) => ({ start, end })),
    );
    if (ordered.length > 0) {
      const inSession = ordered.filter(
        ({ start, end }) => inside(start) && inside(end),
      );
      const candidates = inSession.length ? inSession : ordered;
      arrivals = [...new Set(candidates.map((pair) => pair.start))];
      departures = [...new Set(candidates.map((pair) => pair.end))];
    }
  } else {
    const scheduledArrivals = arrivals.filter(inside);
    const scheduledDepartures = departures.filter(inside);
    if (scheduledArrivals.length) arrivals = scheduledArrivals;
    if (scheduledDepartures.length) departures = scheduledDepartures;
  }
  const pick = (instants: number[]) =>
    instants.length === 1 ? new Date(instants[0]).toISOString() : null;
  const checkIn = pick(arrivals);
  const checkOut = pick(departures);
  return {
    checkIn,
    checkOut,
    meridiemAssumed:
      (checkIn !== null && arrive?.explicit === false) ||
      (checkOut !== null && leave?.explicit === false),
  };
}
