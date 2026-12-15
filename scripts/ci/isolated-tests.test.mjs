import { expect, test } from "bun:test";
import { runQueue, testWorkers } from "./isolated-tests.mjs";

test("the worker limit is bounded and invalid overrides fail closed", () => {
  for (const n of [1, 2, 3, 4]) expect(testWorkers(String(n))).toBe(n);
  for (const n of ["", "0", "5", "-1", "1.5", "4x"])
    expect(() => testWorkers(n)).toThrow("1 to 4");
});
test("a bounded group runs each independent file exactly once", async () => {
  const files = Array.from({ length: 17 }, (_, index) => index);
  for (const workers of [1, 2, 3, 4]) {
    let active = 0,
      peak = 0;
    const ran = [];
    await runQueue(
      files,
      workers,
      async (file) => {
        ran.push(file);
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
      },
      new AbortController().signal,
    );
    expect(peak).toBe(workers);
    expect(active).toBe(0);
    expect(ran).toEqual(files);
  }
});
test("a failure stops new work and drains the other process", async () => {
  const ran = [];
  await expect(
    runQueue(
      [1, 2, 3],
      2,
      async (file) => {
        ran.push(file);
        if (file === 1) throw new Error("fixture failed");
        await new Promise((resolve) => setImmediate(resolve));
        ran.push("finished");
      },
      new AbortController().signal,
    ),
  ).rejects.toThrow("fixture failed");
  expect(ran).toEqual([1, 2, "finished"]);
});
test("an interruption closes the queue and propagates to the active test", async () => {
  const controller = new AbortController();
  const ran = [];
  await expect(
    runQueue(
      [1, 2, 3],
      2,
      async (file, signal) => {
        ran.push(file);
        controller.abort(new Error("interrupted"));
        signal.throwIfAborted();
      },
      controller.signal,
    ),
  ).rejects.toThrow("interrupted");
  expect(ran).toEqual([1]);
});
