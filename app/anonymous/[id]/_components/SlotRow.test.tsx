import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SlotRow } from "./SlotRow";
import {
  guestSlotTiming,
  receiptDate,
  type ReceiptProject,
  type SlotData,
} from "./signup-schedule";

const project: ReceiptProject = {
  id: "project",
  title: "Fictional pantry",
  verification_method: "manual",
  project_timezone: "America/Los_Angeles",
  waiver_required: true,
};
const end = Date.parse("2035-01-04T02:00:00Z");
const slot: SlotData = {
  project_signup_id: "one",
  schedule_id: "oneTime",
  scheduleLabel: "Fictional evening shift",
  status: "approved",
  check_in_time: null,
  check_out_time: null,
  published: false,
  endsAt: end,
};
function receipt(
  changes: Partial<SlotData> = {},
  now = end,
  owner = project,
  projectCancelled = false,
) {
  return renderToStaticMarkup(
    <SlotRow
      slot={{ ...slot, ...changes }}
      project={owner}
      now={now}
      isProjectCancelled={projectCancelled}
      isConfirmed
      onCancel={() => {}}
      onViewWaiver={() => {}}
    />,
  );
}

test("a guest needs both a published session and their own certificate for a certificate link", () => {
  const award = receipt({
    status: "attended",
    published: true,
    certificateId: "matching",
  });
  expect(award).toContain("Hours published");
  expect(award).toContain("/certificates/matching");
  const missing = receipt({ status: "attended", published: true });
  expect(missing).toContain("confirm an award");
  expect(missing).not.toContain("Hours published");
  expect(missing).not.toContain("/certificates/");
  const pending = receipt(
    { status: "attended", certificateId: "unpublished" },
    end + 7 * 86400000,
  );
  expect(pending).toContain("awaiting publication");
  expect(pending).not.toContain("/certificates/");
  expect(pending).not.toContain("48 hours");
});

test("the precise slot end governs cancellation and a signup-only event never reports missed hours", () => {
  expect(receipt({}, end - 1)).toContain("Cancel this slot");
  expect(receipt()).not.toContain("Cancel this slot");
  expect(receipt()).toContain("No attendance recorded");
  expect(
    receipt({}, end, { ...project, verification_method: "signup-only" }),
  ).not.toContain("attendance");
  expect(receipt({}, end - 1, project, true)).not.toContain("Cancel this slot");
  for (const changes of [
    { status: "cancelled" },
    { status: "attended" },
    { endsAt: null },
    { published: true },
    { check_in_time: "2035-01-04T00:00:00Z" },
  ]) {
    expect(receipt(changes, end - 1)).not.toContain("Cancel this slot");
  }
});

test("guest times share the project's timezone, including dates across midnight UTC", () => {
  const check_in_time = "2035-01-04T00:00:00Z";
  const html = receipt(
    { check_in_time, waiverSignature: { signed_at: check_in_time } },
    end - 3600000,
  );
  expect(html).toContain("Jan 3, 2035");
  expect(html).toContain("4:00 PM PST");
  expect(receiptDate(check_in_time, project)).toContain("Jan 3, 2035");
  expect(receiptDate(null, project)).toBe("");
  expect(receiptDate("not-a-time", project)).toBe("");
  expect(guestSlotTiming({ ...slot, check_in_time }, end - 3600000)).toEqual({
    isProjectOver: false,
    percent: 50,
  });
  expect(guestSlotTiming({ ...slot, check_in_time }, end)).toEqual({
    isProjectOver: true,
    percent: 100,
  });
});
