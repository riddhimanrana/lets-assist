/**
 * The waiver viewers load pdf.js through `pdfjs-dist/webpack.mjs`, which sets
 * one shared `GlobalWorkerOptions.workerPort`. pdf.js marks that shared worker
 * `_pendingDestroy` as soon as any loading task starts destroying, and a
 * `getDocument` call made before that destroy settles throws "the worker is
 * being destroyed". An effect re-run (a new URL, a remount, or React's
 * development double-invoke) does exactly that, so releases are queued and
 * every load waits for the queue to drain.
 */
type DestroyableTask = { destroy: () => Promise<void> | void };

let pendingRelease: Promise<void> = Promise.resolve();

export function releasePdfLoadingTask(task: DestroyableTask | null): void {
  if (!task) return;
  pendingRelease = pendingRelease
    .then(() => task.destroy())
    .catch(() => undefined);
}

export function waitForPdfWorkerRelease(): Promise<void> {
  return pendingRelease;
}
