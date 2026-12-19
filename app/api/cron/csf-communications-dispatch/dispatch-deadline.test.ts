import { expect, mock, test } from "bun:test";
mock.module("server-only", () => ({}));
const { createDispatchBudget, beforeDeadline, RunDeadlineExceeded } =
  await import("./dispatch-deadline");

test("each dispatch deadline leaves a bounded settlement window before route termination", () => {
  for (const configured of [
    undefined,
    "invalid",
    "0",
    "-1",
    "45000",
    "999999",
  ]) {
    const budget = createDispatchBudget(100, configured);
    expect(budget).toMatchObject({
      deadlineAt: 45100,
      settlementReserveMs: 5000,
      transportDeadlineAt: 50100,
      minProviderWindowMs: 2000,
    });
  }
  expect(createDispatchBudget(100, "400")).toMatchObject({
    deadlineAt: 500,
    settlementReserveMs: 100,
    transportDeadlineAt: 600,
    minProviderWindowMs: 100,
  });
});

test("an elapsed deadline rejects even an already settled operation", async () => {
  await expect(
    beforeDeadline(Promise.resolve("late"), Date.now() - 1),
  ).rejects.toBeInstanceOf(RunDeadlineExceeded);
  expect(
    await beforeDeadline(Promise.resolve("ready"), Date.now() + 5000),
  ).toBe("ready");
});
