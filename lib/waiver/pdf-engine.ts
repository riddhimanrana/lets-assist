import { safeConsole } from "@/lib/safe-console";
import {
  releasePdfLoadingTask,
  waitForPdfWorkerRelease,
} from "./pdf-task-lifecycle";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
export type { PDFDocumentLoadingTask } from "pdfjs-dist";

let serverWorkerReadyPromise: Promise<void> | null = null;

async function ensurePdfJsWorkerReady() {
  const globalWithWorker = globalThis as typeof globalThis & {
    pdfjsWorker?: { WorkerMessageHandler?: unknown };
  };

  if (globalWithWorker.pdfjsWorker?.WorkerMessageHandler) {
    return;
  }

  if (!serverWorkerReadyPromise) {
    serverWorkerReadyPromise = import("pdfjs-dist/legacy/build/pdf.worker.mjs")
      .then((workerModule) => {
        const workerExport =
          (workerModule as { default?: unknown }).default ?? workerModule;
        globalWithWorker.pdfjsWorker = workerExport as {
          WorkerMessageHandler?: unknown;
        };
      })
      .catch((error) => {
        serverWorkerReadyPromise = null;
        if (process.env.NODE_ENV !== "test") {
          safeConsole.warn("Failed to preload pdf.js worker module:", error);
        }
      });
  }

  await serverWorkerReadyPromise;
}

// The browser detector shares the viewer's bundled worker. A selected file
// must never be parsed by executable code downloaded from a third-party CDN.
// The server keeps the legacy build used by the serverless PDF handlers.
export async function loadPdfEngine() {
  if (typeof window !== "undefined") {
    const engine = await import("pdfjs-dist/webpack.mjs");
    await waitForPdfWorkerRelease();
    return engine;
  }
  const engine = await import("pdfjs-dist/legacy/build/pdf.mjs");
  await ensurePdfJsWorkerReady();
  return engine;
}

export async function closePdfTask(task: PDFDocumentLoadingTask | null) {
  if (!task) return;
  if (typeof window === "undefined") {
    await task.destroy().catch(() => undefined);
    return;
  }
  releasePdfLoadingTask(task);
  await waitForPdfWorkerRelease();
}
