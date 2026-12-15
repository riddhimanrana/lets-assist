import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  releasePdfLoadingTask,
  waitForPdfWorkerRelease,
} from "./pdf-task-lifecycle";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("shared pdf.js worker lifecycle", () => {
  test("a reload waits until the previous loading task finishes destroying", async () => {
    const destroy = deferred();
    const events: string[] = [];
    releasePdfLoadingTask({
      destroy: () => {
        events.push("destroy-started");
        return destroy.promise.then(() => {
          events.push("destroy-finished");
        });
      },
    });

    const load = waitForPdfWorkerRelease().then(() => events.push("load"));
    await Promise.resolve();
    await Promise.resolve();
    expect(events).toEqual(["destroy-started"]);

    destroy.resolve();
    await load;
    expect(events).toEqual(["destroy-started", "destroy-finished", "load"]);
  });

  test("a failed destroy does not block later loads", async () => {
    releasePdfLoadingTask({
      destroy: () => Promise.reject(new Error("worker already gone")),
    });
    await expect(waitForPdfWorkerRelease()).resolves.toBeUndefined();
  });

  test("releases run in order and a missing task is ignored", async () => {
    const order: number[] = [];
    releasePdfLoadingTask(null);
    releasePdfLoadingTask({ destroy: async () => void order.push(1) });
    releasePdfLoadingTask({ destroy: () => void order.push(2) });
    await waitForPdfWorkerRelease();
    expect(order).toEqual([1, 2]);
  });

  test("both waiver viewers wait for the release before loading", () => {
    for (const path of [
      "components/waiver/PdfViewerWithOverlay.tsx",
      "components/waiver/WaiverSigningPdfPane.tsx",
    ]) {
      const source = readFileSync(join(process.cwd(), path), "utf8");
      const wait = source.indexOf("await waitForPdfWorkerRelease();");
      const load = source.indexOf("pdfjsLib.getDocument(");
      expect(wait).toBeGreaterThan(-1);
      expect(wait).toBeLessThan(load);
      expect(source).toContain("releasePdfLoadingTask(loadingTask);");
      expect(source).not.toContain("loadingTask.destroy()");
      expect(source).not.toContain("loadingTask?.destroy()");
    }
  });
});
