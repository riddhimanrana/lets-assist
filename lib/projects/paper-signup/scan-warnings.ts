const pageError =
  /^image_(\d+)_(?:unreadable|failed|illegible|no_rows|other_session|fallback)$/;

/** Page-level extraction problems that need a coordinator's attention. */
export function scanPagesNeedingReview(warnings: readonly string[]) {
  const pages = new Set<number>();
  for (const warning of warnings) {
    const match = pageError.exec(warning);
    if (match) pages.add(Number(match[1]) + 1);
  }
  return [...pages].sort((first, second) => first - second);
}

// The batch's extraction_error field holds a single failure code or a
// comma-separated list of page errors for an otherwise reviewable scan.
export function partialScanErrors(warnings: readonly string[]) {
  const errors = warnings.filter((warning) => pageError.test(warning));
  return errors.length ? errors.join(",") : null;
}
