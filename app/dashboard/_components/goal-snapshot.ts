import "server-only";

import { createHash } from "node:crypto";
import { readGoals } from "./goal-progress";

// Only these values and an opaque revision leave the server. An unavailable
// profile is represented by undefined, never by an empty or damaged document.
export function goalSnapshot(raw: unknown) {
  if (raw === null) return null;
  if (raw === undefined) return undefined;
  return {
    revision: createHash("sha256").update(JSON.stringify(raw)).digest("hex"),
    values: readGoals(raw) ?? null,
  };
}

export type GoalSnapshot = Exclude<ReturnType<typeof goalSnapshot>, undefined>;
