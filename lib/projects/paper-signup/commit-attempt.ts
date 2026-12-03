export type PaperCommitAttempt = {
  key: string;
  allowOverCapacity: boolean;
  signature: string;
  rowIds: string[];
};

type ReviewedCommitInput = {
  projectId: string;
  batchId: string;
  allowOverCapacity: boolean;
  rows: Array<{ id: string; reviewRevision: number; decision: string }>;
};

// An uncertain response keeps its key until the reviewed input changes. Include
// revisions because editing a failed row can change its attendance without
// changing the row IDs accepted by the commit RPC.
export function nextPaperCommitAttempt(
  previous: PaperCommitAttempt | null,
  input: ReviewedCommitInput,
  createKey: () => string = () => crypto.randomUUID(),
): PaperCommitAttempt {
  const rows = input.rows
    .map(({ id, reviewRevision, decision }) => ({
      id,
      reviewRevision,
      decision,
    }))
    .sort((left, right) => left.id.localeCompare(right.id));
  const signature = JSON.stringify({
    projectId: input.projectId,
    batchId: input.batchId,
    allowOverCapacity: input.allowOverCapacity,
    rows,
  });
  if (previous?.signature === signature) return previous;
  return {
    key: createKey(),
    signature,
    allowOverCapacity: input.allowOverCapacity,
    rowIds: rows.map(({ id }) => id),
  };
}

export function readPaperCommitAttempt(
  storageKey: string,
): PaperCommitAttempt | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return null;
    const attempt = JSON.parse(raw);
    return attempt &&
      typeof attempt.key === "string" &&
      typeof attempt.signature === "string" &&
      typeof attempt.allowOverCapacity === "boolean" &&
      Array.isArray(attempt.rowIds) &&
      attempt.rowIds.length > 0 &&
      attempt.rowIds.every((id: unknown) => typeof id === "string")
      ? attempt
      : null;
  } catch {
    return null;
  }
}

export function storePaperCommitAttempt(
  storageKey: string,
  attempt: PaperCommitAttempt | null,
) {
  try {
    if (attempt) sessionStorage.setItem(storageKey, JSON.stringify(attempt));
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The mounted review still holds the request when browser storage is unavailable.
  }
}
