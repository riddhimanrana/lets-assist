import { expect, mock, test } from "bun:test";

let success = true;
let received: FormData | undefined;
mock.module("../outreach/actions", () => ({
  setMyOutreachPreference: async (form: FormData) => {
    received = form;
    return success
      ? { ok: true, data: { subscribed: false, canSubscribe: true } }
      : { ok: false, error: "Could not save your preference." };
  },
}));
const { savePreference } = await import("./actions");

test("an opt-out retry keeps the same request key until the server confirms the change", async () => {
  const initial = {
    subscribed: true,
    canSubscribe: true,
    requestId: crypto.randomUUID(),
  };
  const data = new FormData();
  data.set("organizationId", crypto.randomUUID());
  data.set("requestId", initial.requestId);
  data.set("subscribed", "false");
  success = false;
  const failed = await savePreference(initial, data);
  expect(failed).toMatchObject({
    ...initial,
    error: "Could not save your preference.",
  });
  success = true;
  const saved = await savePreference(failed, data);
  expect(received).toBe(data);
  expect(saved.subscribed).toBe(false);
  expect(saved.requestId).not.toBe(initial.requestId);
  expect(saved.error).toBeUndefined();
});
