import { z } from "zod";

import type { ProjectFeedFilterProps } from "@/components/projects/project-feed/types";
import { projectDiscoveryQuerySchema } from "@/lib/projects/discovery-query";
import type { Locale } from "./locale";

const key = "lets-assist:discovery-language-switch";
const sort = z.enum(["asc", "desc"]).optional();
const date = z.iso.datetime().pipe(z.coerce.date());
const snapshot = z.object({
  target: z.string(),
  savedAt: z.number(),
  searchTerm: z.string().max(200),
  eventTypeFilter: projectDiscoveryQuerySchema.shape.eventType,
  dateFilter: z
    .object({ from: date, to: date.optional() })
    .refine(({ from, to }) => !to || from <= to)
    .optional(),
  dateSort: sort,
  volunteersSort: sort,
});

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

export function takeDiscoveryFilters(locale: Locale) {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return;
    window.sessionStorage.removeItem(key);
    const result = snapshot.safeParse(JSON.parse(raw));
    if (!result.success || result.data.target !== locale) return;
    const age = Date.now() - result.data.savedAt;
    if (age >= 0 && age < 60_000) return result.data;
  } catch {
    // Start with the usual defaults if the handoff is unavailable or invalid.
  }
}
