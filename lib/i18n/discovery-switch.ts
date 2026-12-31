import type { ProjectFeedFilterProps } from "@/components/projects/project-feed/types";
import {
  projectEventTypes,
  projectSearchLimit,
} from "@/lib/projects/discovery-constraints";
import type { Locale } from "./locale";

const key = "lets-assist:discovery-language-switch";
type Filters = Pick<
  ProjectFeedFilterProps,
  | "searchTerm"
  | "eventTypeFilter"
  | "dateFilter"
  | "dateSort"
  | "volunteersSort"
>;

// Only the mounted guest feed participates. Typing never writes to storage.
let current: Filters | undefined;
export function registerDiscoveryFilters(filters: Filters) {
  current = filters;
  return () => {
    if (current === filters) current = undefined;
  };
}

export function saveDiscoveryFilters(target: Locale) {
  if (!current) return;
  try {
    window.sessionStorage.setItem(
      key,
      JSON.stringify({ target, savedAt: Date.now(), ...current }),
    );
  } catch {
    // The language picker still works when the browser blocks storage.
  }
}

function validSort(value: unknown): value is Filters["dateSort"] {
  return value === undefined || value === "asc" || value === "desc";
}

function storedDate(value: unknown) {
  if (typeof value !== "string") return;
  const date = new Date(value);
  if (Number.isFinite(date.getTime()) && date.toISOString() === value)
    return date;
}

// The language picker loads on every route. Keep the API validator out of
// its bundle and read only the fields written by saveDiscoveryFilters.
export function takeDiscoveryFilters(locale: Locale): Filters | undefined {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return;
    window.sessionStorage.removeItem(key);
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== "object") return;
    const {
      target,
      savedAt,
      searchTerm,
      eventTypeFilter,
      dateFilter,
      dateSort,
      volunteersSort,
    } = data as Record<string, unknown>;
    if (
      target !== locale ||
      typeof savedAt !== "number" ||
      !Number.isFinite(savedAt)
    )
      return;
    const age = Date.now() - savedAt;
    if (age < 0 || age >= 60_000) return;
    if (
      typeof searchTerm !== "string" ||
      searchTerm.length > projectSearchLimit
    )
      return;
    if (!validSort(dateSort) || !validSort(volunteersSort)) return;
    const eventType = projectEventTypes.find(
      (type) => type === eventTypeFilter,
    );
    if (eventTypeFilter !== eventType) return;

    let range: Filters["dateFilter"];
    if (dateFilter !== undefined) {
      if (
        !dateFilter ||
        typeof dateFilter !== "object" ||
        !("from" in dateFilter)
      )
        return;
      const from = storedDate(dateFilter.from);
      if (!from) return;
      const to = "to" in dateFilter ? storedDate(dateFilter.to) : undefined;
      if ("to" in dateFilter && (!to || to < from)) return;
      range = { from, to };
    }
    return {
      searchTerm,
      dateFilter: range,
      eventTypeFilter: eventType,
      dateSort,
      volunteersSort,
    };
  } catch {
    // Start with the usual defaults if the handoff is unavailable or invalid.
  }
}
