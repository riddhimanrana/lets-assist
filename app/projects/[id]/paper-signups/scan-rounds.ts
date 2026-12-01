/**
 * One capture can hold more photos than one scan accepts. The photos are
 * split, in the order they were taken, into scans the database already
 * supports. Each scan is reviewed and saved on its own; the extra scans wait
 * under "Unfinished attendance drafts" on the same page.
 */

/** Split items into consecutive groups of at most `size`. */
export function splitIntoRounds<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1)
    throw new RangeError("round size must be a positive integer");
  const rounds: T[][] = [];
  for (let start = 0; start < items.length; start += size)
    rounds.push(items.slice(start, start + size));
  return rounds;
}

/** "photos 11–20" for the second round of ten, "photo 21" for a single one. */
export function roundPhotoRange(round: number, size: number, count: number) {
  const first = round * size + 1;
  const last = first + count - 1;
  return count === 1 ? `photo ${first}` : `photos ${first}–${last}`;
}

export interface FinishedRound {
  rowCount: number;
  imagesProcessed: number;
  pagesNeedingReview: number[];
}

/** What to tell the organizer once every round has been read. */
export function roundsSummary(rounds: readonly FinishedRound[]) {
  const rows = rounds.reduce((sum, round) => sum + round.rowCount, 0);
  const photos = rounds.reduce((sum, round) => sum + round.imagesProcessed, 0);
  const read = `Read ${rows} row${rows === 1 ? "" : "s"} from ${photos} photo${photos === 1 ? "" : "s"}`;
  if (rounds.length <= 1) return `${read}.`;
  return `${read} in ${rounds.length} scans. Review this one first; the other ${rounds.length - 1 === 1 ? "scan is" : `${rounds.length - 1} scans are`} under Unfinished attendance drafts.`;
}
