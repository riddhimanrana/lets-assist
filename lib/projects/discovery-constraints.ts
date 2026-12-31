import type { EventType } from "@/types/common";

export const projectEventTypes = [
  "oneTime",
  "multiDay",
  "sameDayMultiArea",
] as const satisfies readonly EventType[];
export const projectSearchLimit = 200;
