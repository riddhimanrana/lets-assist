import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  AnonymousSignupData,
  Project,
  WaiverSignatureInput,
} from "@/types";
import type { GuestSlotResult } from "./useProjectSignupSubmit";
import type { SignupActionResult } from "./server/signup";

const action = mock(async (): Promise<SignupActionResult> => ({
  success: true,
}));
const refresh = mock(() => {});
const toasts = {
  error: mock((message: string) => message),
  success: mock((message: string) => message),
  info: mock((message: string) => message),
};
mock.module("./actions", () => ({ signUpForProject: action }));
mock.module("./signup-client-debug", () => ({
  logSignupClientDebug: () => {},
}));
mock.module("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
mock.module("sonner", () => ({ toast: toasts }));
mock.module("@/lib/safe-console", () => ({ safeConsole: { error() {} } }));
const { useProjectSignupSubmit } = await import("./useProjectSignupSubmit");
const guest = { name: "Guest volunteer", email: "volunteer@example.test" };

beforeEach(() => {
  action.mockReset().mockResolvedValue({ success: true });
  refresh.mockClear();
  for (const toast of Object.values(toasts)) toast.mockClear();
});

function mount(
  ids: string[],
  demoMode = false,
  refetchAttendees = async () => {},
) {
  const closeAnonymousFlows = mock(() => {});
  const setGuestOutcomes = mock((outcomes: GuestSlotResult[]) => outcomes);
  const setShowConfirmationAlert = mock((open: boolean) => open);
  const setConfirmationEmailAccepted = mock((ok: boolean) => ok);
  const setResendAnonymousId = mock((id: string | null) => id);
  const setShowResendDialog = mock((open: boolean) => open);
  let signedUp: Record<string, boolean> = {};
  let busy: Record<string, boolean> = {};
  let signup!: ReturnType<typeof useProjectSignupSubmit>;
  function Harness() {
    signup = useProjectSignupSubmit({
      setGuestOutcomes,
      project: { id: "fixture" } as Project,
      currentScheduleId: ids[0],
      selectedAnonymousScheduleIds: ids,
      anonymousSlotOptions: ids.map((id) => ({
        scheduleId: id,
        title: id,
        subtitle: "",
      })),
      demoMode,
      setLoadingStates: (update) => {
        busy = typeof update === "function" ? update(busy) : update;
      },
      setHasSignedUp: (update) => {
        signedUp = typeof update === "function" ? update(signedUp) : update;
      },
      setRemainingSlots: () => {},
      setAnonymousDialogOpen: () => {},
      setAnonymousSlotSelectionOpen: () => {},
      setShowSignupConfirmation: () => {},
      refetchAttendees,
      setShowConfirmationAlert,
      setConfirmationEmailAccepted,
      setResendAnonymousId,
      setShowResendDialog,
      closeAnonymousFlows,
    });
    return null;
  }
  renderToStaticMarkup(<Harness />);
  return {
    setGuestOutcomes,
    submit: signup.handleAnonymousSubmit,
    confirm: signup.handleSignUp,
    signedUp: () => signedUp,
    busy: () => busy,
    closeAnonymousFlows,
    setShowConfirmationAlert,
    setConfirmationEmailAccepted,
    setResendAnonymousId,
    setShowResendDialog,
  };
}

test("a multi-slot demo stays local", async () => {
  const signup = mount(["setup", "cleanup"], true);
  await signup.submit(guest);
  expect(action).not.toHaveBeenCalled();
  expect(toasts.info).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  expect(signup.closeAnonymousFlows).toHaveBeenCalledTimes(1);
});

for (const ids of [["setup"], ["setup", "cleanup"]]) {
  test(`double submission starts one batch of ${ids.length} slot(s)`, async () => {
    const signup = mount(ids);
    const first = signup.submit(guest);
    const second = signup.submit(guest);
    expect(action).toHaveBeenCalledTimes(1);
    await Promise.all([first, second]);
    expect(action).toHaveBeenCalledTimes(ids.length);
    expect(signup.closeAnonymousFlows).toHaveBeenCalledTimes(1);
    expect(Object.values(signup.busy()).some(Boolean)).toBe(false);
  });
}

test("an interrupted batch reports earlier saved slots, stops, and clears every busy state", async () => {
  action
    .mockResolvedValueOnce({
      success: true,
      needsConfirmation: true,
      confirmationDelivery: "accepted",
    })
    .mockRejectedValueOnce(new Error("connection lost"));
  const signup = mount(["setup", "cleanup", "standby"]);
  await signup.submit(guest);
  expect(action).toHaveBeenCalledTimes(2);
  expect(signup.setShowConfirmationAlert).toHaveBeenLastCalledWith(true);
  expect(signup.setConfirmationEmailAccepted).toHaveBeenLastCalledWith(true);
  expect(toasts.error.mock.calls[0][0]).toContain("check");
  expect(toasts.error.mock.calls[0][0]).toContain("1 remaining slot");
  expect(signup.busy()).toEqual({
    setup: false,
    cleanup: false,
    standby: false,
  });
});

test("a partial success never skips the first receipt or loses the waiver", async () => {
  const waiver = { signerName: guest.name } as WaiverSignatureInput;
  action
    .mockResolvedValueOnce({ error: "Slot full" })
    .mockResolvedValueOnce({
      success: true,
      anonymousContinuationToken: "fixture-continuation",
    })
    .mockResolvedValueOnce({ success: true });
  const signup = mount(["setup", "booth", "booth", "cleanup"]);
  await signup.submit(guest, waiver);
  const calls = action.mock.calls as unknown as [
    string,
    string,
    AnonymousSignupData,
    unknown,
    WaiverSignatureInput | null,
  ][];
  expect(calls.map((call) => call[1])).toEqual(["setup", "booth", "cleanup"]);
  expect(calls[1][2].skipConfirmationEmail).toBeFalsy();
  expect(calls[1][4]).toEqual(waiver);
  expect(calls[2][2].skipConfirmationEmail).toBe(true);
  expect(calls[2][4]).toBeNull();
  expect(signup.signedUp()).toEqual({ booth: true, cleanup: true });
  expect(refresh).toHaveBeenCalledTimes(1);
});

test("a pending guest can request a new confirmation when no selected slots were added", async () => {
  action.mockResolvedValue({
    error: "Pending",
    canResend: true,
    anonymousSignupId: "guest-id",
  });
  const signup = mount(["setup", "booth"]);
  await signup.submit(guest);
  expect(signup.setResendAnonymousId).toHaveBeenCalledWith("guest-id");
  expect(signup.setShowResendDialog).toHaveBeenCalledTimes(1);
  expect(signup.closeAnonymousFlows).toHaveBeenCalledTimes(1);
  expect(signup.signedUp()).toEqual({});
});

test("a failed attendee refresh cannot turn a confirmed signup into another attempt", async () => {
  const signup = mount(["setup"], false, async () => {
    throw new Error("roster unavailable");
  });
  expect(await signup.confirm("setup")).toEqual({ success: true });
  expect(action).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(signup.signedUp()).toEqual({ setup: true });
  expect(toasts.error).not.toHaveBeenCalled();
});

test("an incomplete guest result stops the batch and keeps the dialog open", async () => {
  action.mockResolvedValueOnce({});
  const signup = mount(["setup", "cleanup"]);
  const message = await signup.submit(guest);
  expect(message).toContain("check your email");
  expect(message).toContain("setup");
  expect(action).toHaveBeenCalledTimes(1);
  expect(signup.closeAnonymousFlows).not.toHaveBeenCalled();
  expect(toasts.success).not.toHaveBeenCalled();
});

test("only a completed guest retry closes the form", async () => {
  action
    .mockResolvedValueOnce({ error: "Enter a valid phone number." })
    .mockResolvedValueOnce({ success: true });
  const signup = mount(["setup"]);
  expect(await signup.submit(guest)).toBe("Enter a valid phone number.");
  expect(signup.closeAnonymousFlows).not.toHaveBeenCalled();
  expect(await signup.submit(guest)).toBeUndefined();
  expect(signup.closeAnonymousFlows).toHaveBeenCalledTimes(1);
});

test("a pending slot remains visible alongside a newly saved slot", async () => {
  action
    .mockResolvedValueOnce({
      success: true,
      needsConfirmation: true,
      confirmationDelivery: "accepted",
    })
    .mockResolvedValueOnce({
      error: "This slot awaits confirmation.",
      canResend: true,
      anonymousSignupId: "guest-id",
    });
  const signup = mount(["setup", "booth"]);
  await signup.submit(guest);
  expect(signup.setShowConfirmationAlert).toHaveBeenLastCalledWith(true);
  expect(signup.setConfirmationEmailAccepted).toHaveBeenLastCalledWith(true);
  expect(signup.setShowResendDialog).not.toHaveBeenCalled();
  expect(toasts.info.mock.calls[0]).toEqual([
    "booth is already awaiting email confirmation.",
  ]);
});

test("a spent challenge pauses after a pending slot and resumes without replaying it", async () => {
  action
    .mockResolvedValueOnce({
      error: "Pending",
      canResend: true,
      anonymousSignupId: "guest-id",
    })
    .mockResolvedValueOnce({
      success: true,
      anonymousContinuationToken: "next",
    })
    .mockResolvedValueOnce({ success: true });
  const signup = mount(["setup", "booth", "cleanup"]);
  expect(await signup.submit({ ...guest, captchaToken: "first" })).toContain(
    "continue with booth",
  );
  expect(action).toHaveBeenCalledTimes(1);
  expect(signup.closeAnonymousFlows).not.toHaveBeenCalled();
  await signup.submit({ ...guest, captchaToken: "second" });
  const calls = action.mock.calls as unknown as [
    string,
    string,
    AnonymousSignupData,
  ][];
  expect(
    calls.map(([, id, values]) => [
      id,
      values.captchaToken,
      values.continuationToken,
    ]),
  ).toEqual([
    ["setup", "first", undefined],
    ["booth", "second", undefined],
    ["cleanup", undefined, "next"],
  ]);
  expect(
    signup.setGuestOutcomes.mock.calls.at(-1)?.[0].map((item) => item.detail),
  ).toEqual([
    "Already awaiting email confirmation.",
    "Signed up.",
    "Signed up.",
  ]);
});

test("changing the guest after a refusal restarts the full selection", async () => {
  action.mockResolvedValueOnce({ error: "Unavailable" }).mockResolvedValueOnce({
    success: true,
    anonymousContinuationToken: "next",
  });
  const signup = mount(["setup", "booth"]);
  await signup.submit({ ...guest, captchaToken: "first" });
  await signup.submit({
    ...guest,
    email: "other@example.test",
    captchaToken: "second",
  });
  expect(action).toHaveBeenCalledTimes(3);
  expect(signup.signedUp()).toEqual({ setup: true, booth: true });
});

test("every slot is named in a partial result, including each unavailable slot", async () => {
  action
    .mockResolvedValueOnce({ success: true, needsConfirmation: true })
    .mockResolvedValueOnce({ error: "Full" })
    .mockResolvedValueOnce({ error: "Cancelled" });
  const signup = mount(["setup", "booth", "cleanup"]);
  await signup.submit(guest);
  expect(signup.setGuestOutcomes).toHaveBeenLastCalledWith([
    { scheduleId: "setup", title: "setup", detail: "Saved. Confirm by email." },
    { scheduleId: "booth", title: "booth", detail: "Full" },
    { scheduleId: "cleanup", title: "cleanup", detail: "Cancelled" },
  ]);
});

test("a saved slot without continuation never reuses the challenge for later slots", async () => {
  action.mockResolvedValueOnce({ success: true });
  const signup = mount(["setup", "booth", "staff"]);
  await signup.submit({ ...guest, captchaToken: "first" });
  expect(action).toHaveBeenCalledTimes(1);
  expect(
    signup.setGuestOutcomes.mock.calls.at(-1)?.[0].map((item) => item.detail),
  ).toEqual([
    "Signed up.",
    "Skipped. No request was sent.",
    "Skipped. No request was sent.",
  ]);
  expect(signup.signedUp()).toEqual({ setup: true });
  expect(signup.closeAnonymousFlows).toHaveBeenCalledTimes(1);
});

test("a refused security check retries the same first slot before continuing", async () => {
  action
    .mockResolvedValueOnce({ error: "Security verification failed." })
    .mockResolvedValueOnce({
      success: true,
      anonymousContinuationToken: "next",
    })
    .mockResolvedValueOnce({ success: true });
  const signup = mount(["setup", "booth"]);
  const message = await signup.submit({ ...guest, captchaToken: "expired" });
  expect(message).toContain("Security verification failed.");
  expect(message).not.toContain("continue with booth");
  expect(action).toHaveBeenCalledTimes(1);
  await signup.submit({ ...guest, captchaToken: "fresh" });
  const requests = action.mock.calls as unknown as [
    string,
    string,
    AnonymousSignupData,
  ][];
  expect(requests.map(([, id, data]) => [id, data.captchaToken])).toEqual([
    ["setup", "expired"],
    ["setup", "fresh"],
    ["booth", undefined],
  ]);
  expect(signup.signedUp()).toEqual({ setup: true, booth: true });
});

test("a failed check after a full slot preserves the retry position", async () => {
  action
    .mockResolvedValueOnce({ error: "Full", slotUnavailable: true })
    .mockResolvedValueOnce({ error: "Verification rejected." })
    .mockResolvedValueOnce({
      success: true,
      anonymousContinuationToken: "next",
    })
    .mockResolvedValueOnce({ success: true });
  const signup = mount(["setup", "booth", "cleanup"]);
  expect(await signup.submit({ ...guest, captchaToken: "first" })).toContain(
    "continue with booth",
  );
  expect(await signup.submit({ ...guest, captchaToken: "refused" })).toContain(
    "Verification rejected.",
  );
  await signup.submit({ ...guest, captchaToken: "fresh" });
  const requests = action.mock.calls as unknown as [
    string,
    string,
    AnonymousSignupData,
  ][];
  expect(requests.map(([, id]) => id)).toEqual([
    "setup",
    "booth",
    "booth",
    "cleanup",
  ]);
  expect(signup.signedUp()).toEqual({ booth: true, cleanup: true });
});
