import "server-only";
import { withRetryableSupabaseQuery } from "./retry-query";

// Callers supply the ownership filters, the first exact count, and stable
// ascending id pages. Never render partial totals on a truncated response.
type Page<T> = {
  data: T[] | null;
  count: number | null;
  error: { code?: string; message?: string } | null;
};
export async function readKeysetRows<T extends { id: string }>(
  read: (after: string | null) => PromiseLike<Page<T>>,
  canRestart = true,
): Promise<T[] | null> {
  const rows: T[] = [];
  let total: number | null = null;
  let after: string | null = null;
  do {
    const result = await withRetryableSupabaseQuery(() => read(after));
    const batch = result.data;
    if (result.error || !batch) return null;
    total ??= result.count;
    if (total === null || !Number.isSafeInteger(total) || total < 0)
      return null;
    // A concurrent deletion can exhaust the cursor early. Discard that
    // snapshot and recount once. Never retry denied reads or invalid cursors.
    if (batch.length === 0 && rows.length < total)
      return canRestart ? readKeysetRows(read, false) : null;
    for (const row of batch) {
      if (!row.id || (after !== null && row.id <= after)) return null;
      after = row.id;
      rows.push(row);
    }
  } while (rows.length < total);
  if (rows.length === total) return rows;
  return canRestart ? readKeysetRows(read, false) : null;
}
