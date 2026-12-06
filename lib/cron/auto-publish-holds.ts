const holdReasons = [
  "historical",
  "oversized",
  "invalidAttendance",
  "missingCreator",
  "invalidSchedule",
] as const;

const exclusionReasons = ["historical", "invalidAttendance"] as const;
export type HeldSessionCounts = Record<(typeof holdReasons)[number], number>;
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

type HoursHoldInventory = {
  heldSessions: HeldSessionCounts;
  // Older claims did not prove any exclusions. Keep all their holds actionable.
  excludedBeforeApproval?: ExcludedBeforeApproval;
};

export function readHoursHoldInventory(
  heldSessions: unknown,
  excludedBeforeApproval: unknown,
): HoursHoldInventory | null {
  if (!hasExactCounts(heldSessions, holdReasons)) return null;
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
