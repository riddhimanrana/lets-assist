import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { format } from "date-fns";
import {
  fireEvent,
  installMinimalDom,
  type MinimalElement,
} from "@/tests/support/minimal-dom";
import type { Project } from "@/types";
import type { Attendance } from "./attendance-format";

const { document } = installMinimalDom();
const project = { id: "project", verification_method: "manual" } as Project;
const arrival = "2026-05-10T15:00:00Z";
const departure = "2026-05-10T16:30:00Z";
function signup(
  id: string,
  checkIn: string | null,
  checkOut: string | null = null,
): Attendance {
  return {
    id,
    schedule_id: "morning",
    user_id: id,
    anonymous_id: null,
    profile: { full_name: id, username: id, email: id + "@example.test" },
    check_in_time: checkIn,
    check_out_time: checkOut,
  };
}
const initial = [
  signup("Ada", arrival),
  signup("Bo", null),
  signup("Cam", arrival, departure),
];
const checkedOut = [signup("Ada", arrival, departure), ...initial.slice(1)];
type Read = { data: Attendance[]; error: null } | { data: null; error: Error };
type Save = { success: boolean; error?: string; checkOutTime?: string };
const read = mock<() => Promise<Read>>();
const checkIn = mock<(id: string) => Promise<Save>>();
const checkOut = mock<(id: string) => Promise<Save>>();
const toast = { success: mock(), error: mock() };

mock.module("@/lib/supabase/client", () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: project, error: null }),
          order: read,
        }),
      }),
    }),
  }),
}));
mock.module("@/app/projects/[id]/actions", () => ({
  checkInParticipant: checkIn,
  checkOutParticipant: checkOut,
}));
mock.module("sonner", () => ({ toast }));
mock.module("next/navigation", () => ({ useRouter: () => ({}) }));
mock.module("../ProjectToolBreadcrumb", () => ({
  ProjectToolBreadcrumb: () => null,
}));
mock.module("@/components/ui/select", () => ({
  Select: () => null,
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AttendanceClient } = await import("./AttendanceClient");
let container: MinimalElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  mock.clearAllMocks();
  read.mockReset().mockResolvedValue({ data: initial, error: null });
  checkIn.mockReset().mockResolvedValue({ success: true });
  checkOut
    .mockReset()
    .mockResolvedValue({ success: true, checkOutTime: departure });
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  await act(async () =>
    root.render(
      <AttendanceClient
        projectId={project.id}
        initialAvailability={{ isActive: true, project }}
      />,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
});

function row(name: string) {
  const entry = container.find(
    (e) => e.tagName === "TR" && e.textContent.includes(name),
  );
  if (!entry) throw new Error(`Missing attendance row for ${name}`);
  return entry;
}

function button(label: string, name?: string) {
  const scope = name ? row(name) : container;
  const control = scope.find(
    (e) => e.tagName === "BUTTON" && e.textContent === label,
  );
  if (!control) throw new Error("Missing " + label + " for " + name);
  return control;
}
const click = (control: MinimalElement) =>
  act(async () => {
    fireEvent(control, "click");
  });

test("a completed signup cannot be checked out again", () => {
  expect(button("Check out", "Cam").hasAttribute("disabled")).toBe(true);
});

test("two clicks submit one checkout and only lock that signup until the roster loads", async () => {
  const save = Promise.withResolvers<Save>();
  const roster = Promise.withResolvers<Read>();
  checkOut.mockImplementationOnce(() => save.promise);
  read.mockImplementationOnce(() => roster.promise);
  const checkout = button("Check out", "Ada");
  await act(async () => {
    fireEvent(checkout, "click");
    fireEvent(checkout, "click");
  });
  expect(checkOut.mock.calls).toEqual([["Ada"]]);
  expect(checkout.hasAttribute("disabled")).toBe(true);
  expect(button("Check in", "Bo").hasAttribute("disabled")).toBe(false);
  await act(async () =>
    save.resolve({ success: true, checkOutTime: departure }),
  );
  expect(checkout.hasAttribute("disabled")).toBe(true);
  await act(async () => roster.resolve({ data: checkedOut, error: null }));
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  expect(row("Ada").textContent).not.toContain("Not checked out");
});

test("Refresh recovers a lost checkout reply and failed read without repeating the write", async () => {
  checkOut.mockRejectedValueOnce(new Error("Lost response"));
  read.mockResolvedValueOnce({ data: null, error: new Error("Unavailable") });
  await click(button("Check out", "Ada"));
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringContaining("Could not confirm check-out"),
  );
  expect(toast.success).not.toHaveBeenCalled();
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  expect(
    container.find((e) => e.getAttribute("role") === "alert")?.textContent,
  ).toContain("Refresh");
  read.mockResolvedValueOnce({ data: checkedOut, error: null });
  await click(button("Refresh"));
  expect(checkOut.mock.calls).toEqual([["Ada"]]);
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  expect(row("Ada").textContent).not.toContain("Not checked out");
  expect(container.find((e) => e.getAttribute("role") === "alert")).toBeNull();
});

test("a lost reply allows a manual retry once a fresh roster shows no departure", async () => {
  const roster = Promise.withResolvers<Read>();
  checkOut.mockRejectedValueOnce(new Error("Lost response"));
  read.mockImplementationOnce(() => roster.promise);
  await click(button("Check out", "Ada"));
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  await act(async () => roster.resolve({ data: initial, error: null }));
  expect(checkOut.mock.calls).toEqual([["Ada"]]);
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(false);
  read.mockResolvedValueOnce({ data: checkedOut, error: null });
  await click(button("Check out", "Ada"));
  expect(checkOut.mock.calls).toEqual([["Ada"], ["Ada"]]);
  expect(row("Ada").textContent).not.toContain("Not checked out");
});

test("a rejected check-in shows the error and permits a retry", async () => {
  checkIn.mockResolvedValueOnce({ success: false, error: "Check-in declined" });
  await click(button("Check in", "Bo"));
  expect(toast.error).toHaveBeenCalledWith("Check-in declined");
  expect(button("Check in", "Bo").hasAttribute("disabled")).toBe(false);
  read.mockResolvedValueOnce({ data: [signup("Bo", arrival)], error: null });
  await click(button("Check in", "Bo"));
  expect(checkIn.mock.calls).toEqual([["Bo"], ["Bo"]]);
  expect(button("Check in", "Bo").hasAttribute("disabled")).toBe(true);
  expect(button("Check out", "Bo").hasAttribute("disabled")).toBe(false);
});

test("an older refresh cannot reopen a signup after checkout", async () => {
  const stale = Promise.withResolvers<Read>();
  read.mockImplementationOnce(() => stale.promise);
  await click(button("Refresh"));
  read.mockResolvedValueOnce({ data: checkedOut, error: null });
  await click(button("Check out", "Ada"));
  await act(async () => stale.resolve({ data: initial, error: null }));
  expect(checkOut.mock.calls).toEqual([["Ada"]]);
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  expect(row("Ada").textContent).not.toContain("Not checked out");
  expect(container.find((e) => e.getAttribute("role") === "alert")).toBeNull();
});

test("a confirmed checkout keeps its server time if the roster request throws", async () => {
  read.mockRejectedValueOnce(new Error("Network unavailable"));
  await click(button("Check out", "Ada"));
  expect(row("Ada").textContent).toContain(
    format(new Date(departure), "h:mm a"),
  );
  expect(button("Check out", "Ada").hasAttribute("disabled")).toBe(true);
  expect(button("Refresh").hasAttribute("disabled")).toBe(false);
  expect(toast.error).toHaveBeenCalledWith("Failed to load attendance records");
});

test("another signup's refresh keeps a pending check-in locked", async () => {
  const save = Promise.withResolvers<Save>();
  checkIn.mockImplementationOnce(() => save.promise);
  await click(button("Check in", "Bo"));
  read.mockResolvedValueOnce({ data: checkedOut, error: null });
  await click(button("Check out", "Ada"));
  expect(row("Ada").textContent).not.toContain("Not checked out");
  expect(button("Check in", "Bo").hasAttribute("disabled")).toBe(true);
  read.mockResolvedValueOnce({
    data: [checkedOut[0], signup("Bo", arrival)],
    error: null,
  });
  await act(async () => save.resolve({ success: true }));
  expect(button("Check out", "Bo").hasAttribute("disabled")).toBe(false);
  expect(checkIn.mock.calls).toEqual([["Bo"]]);
});
