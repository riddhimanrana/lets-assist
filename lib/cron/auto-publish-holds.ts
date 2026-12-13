const holdReasons = [
  "historical",
  "oversized",
  "invalidAttendance",
  "missingCreator",
  "invalidSchedule",
] as const;
// Added by migration 20261213223000. A claim from an older database omits it:
// those claims selected such sessions instead of holding them.
const reviewHoldReasons = ["outsideSchedule"] as const;

const exclusionReasons = ["historical", "invalidAttendance"] as const;
export type HeldSessionCounts = Record<(typeof holdReasons)[number], number> &
  Partial<Record<(typeof reviewHoldReasons)[number], number>>;
export type ExcludedBeforeApproval = Record<
  (typeof exclusionReasons)[number],
  number
>;

function hasExactCounts<Key extends string>(
  value: unknown,
  keys: readonly Key[],
): value is Record<Key, number> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const counts = value as Record<string, unknown>;
  return (
    Reflect.ownKeys(counts).length === keys.length &&
    keys.every(
      (key) =>
        Object.hasOwn(counts, key) &&
        Number.isSafeInteger(counts[key]) &&
        Number(counts[key]) >= 0,
    )
  );
}

// Exactly the five original reasons, or those plus every review reason.
function readHeldSessions(value: unknown): HeldSessionCounts | null {
  if (
    hasExactCounts(value, holdReasons) ||
    hasExactCounts(value, [...holdReasons, ...reviewHoldReasons])
  )
    return value;
  return null;
}

type HoursHoldInventory = {
  heldSessions: HeldSessionCounts;
  // Older claims did not prove any exclusions. Keep all their holds actionable.
  excludedBeforeApproval?: ExcludedBeforeApproval;
};

export function readHoursHoldInventory(
  rawHeldSessions: unknown,
  excludedBeforeApproval: unknown,
): HoursHoldInventory | null {
  const heldSessions = readHeldSessions(rawHeldSessions);
  if (!heldSessions) return null;
  if (excludedBeforeApproval === undefined) return { heldSessions };
  if (
    !hasExactCounts(excludedBeforeApproval, exclusionReasons) ||
    exclusionReasons.some(
      (reason) => excludedBeforeApproval[reason] > heldSessions[reason],
    )
  )
    return null;
  return { heldSessions, excludedBeforeApproval };
}
