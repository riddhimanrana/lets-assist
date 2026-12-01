// Run in a child process so component mocks cannot leak into other suites.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  PaperScanBatchView,
  PaperScanSlotOption,
} from "./PaperSignupsClient";

type CaptureProps = {
  slot: PaperScanSlotOption;
  existingBatch: PaperScanBatchView | null;
};
type SlotStepProps = { selectedSlotId: string | null; manual: boolean };
let capture: CaptureProps | null = null;
let slotStep: SlotStepProps | null = null;
mock.module("next/navigation", () => ({ useRouter: () => ({ refresh() {} }) }));
mock.module("./actions", () => ({
  discardPaperScanBatch() {},
  retryPaperScanCertificates() {},
}));
mock.module("./manual-actions", () => ({ startManualAttendance() {} }));
mock.module("./CaptureStep", () => ({
  CaptureStep: (props: CaptureProps) => {
    capture = props;
    return <div>Photo capture step</div>;
  },
}));
mock.module("./ScheduleSlotStep", () => ({
  ScheduleSlotStep: (props: SlotStepProps) => {
    slotStep = props;
    return <div>Session choice step</div>;
  },
}));
mock.module("./ReviewTable", () => ({
  ReviewTable: () => <div>Review step</div>,
}));
const { PaperSignupsClient } = await import("./PaperSignupsClient");

const slot = (id: string, aliases: string[] = [id]): PaperScanSlotOption => ({
  id,
  aliases,
  label: `${id} session`,
  windowStartsAt: 0,
  windowEndsAt: 3600000,
});
const morning = slot("morning");
const afternoon = slot("afternoon", ["afternoon", "role-1"]);

function open(options: {
  slotOptions: PaperScanSlotOption[];
  initialMode?: "scan" | "manual";
  initialSlotId?: string | null;
  initialBatch?: PaperScanBatchView | null;
  projectStatus?: string;
}) {
  capture = null;
  slotStep = null;
  const markup = renderToStaticMarkup(
    <PaperSignupsClient
      projectId="fictional-project"
      projectTitle="Fictional project"
      projectTimezone="UTC"
      projectStatus={options.projectStatus ?? "completed"}
      publishedState={{}}
      slotOptions={options.slotOptions}
      initialBatch={options.initialBatch ?? null}
      initialRows={[]}
      activeWindow={null}
      {...(options.initialMode ? { initialMode: options.initialMode } : {})}
      {...(options.initialSlotId !== undefined
        ? { initialSlotId: options.initialSlotId }
        : {})}
    />,
  );
  return {
    markup,
    capture: capture as CaptureProps | null,
    slotStep: slotStep as SlotStepProps | null,
  };
}

// Scanning a project with one session has nothing to choose.
const single = open({ slotOptions: [morning] });
assert.ok(single.markup.includes("Photo capture step"));
assert.equal(single.markup.includes("Session choice step"), false);
assert.equal(single.capture?.slot.id, "morning");
assert.equal(single.capture?.existingBatch, null);

// Several sessions are chosen by the organizer.
const several = open({ slotOptions: [morning, afternoon] });
assert.ok(several.markup.includes("Session choice step"));
assert.equal(several.markup.includes("Photo capture step"), false);
assert.deepEqual(several.slotStep, {
  ...several.slotStep,
  selectedSlotId: null,
  manual: false,
});
assert.ok(several.markup.includes("Add attendance manually"));

// A sheet's QR code names its session, so the choice is already made.
const fromSheet = open({
  slotOptions: [morning, afternoon],
  initialSlotId: "afternoon",
});
assert.ok(fromSheet.markup.includes("Photo capture step"));
assert.equal(fromSheet.markup.includes("Session choice step"), false);
assert.equal(fromSheet.capture?.slot.id, "afternoon");
assert.equal(fromSheet.capture?.existingBatch, null);

// A QR code that names no session falls back to the ordinary rules.
const unknownSheet = open({
  slotOptions: [morning, afternoon],
  initialSlotId: null,
});
assert.ok(unknownSheet.markup.includes("Session choice step"));
assert.equal(
  open({ slotOptions: [morning], initialSlotId: null }).capture?.slot.id,
  "morning",
);

// Manual entry always asks, even for one session or a sheet link.
for (const manual of [
  open({ slotOptions: [morning], initialMode: "manual" }),
  open({
    slotOptions: [morning, afternoon],
    initialMode: "manual",
    initialSlotId: "afternoon",
  }),
]) {
  assert.ok(manual.markup.includes("Session choice step"));
  assert.equal(manual.markup.includes("Photo capture step"), false);
  assert.equal(manual.slotStep?.selectedSlotId, null);
  assert.equal(manual.slotStep?.manual, true);
  assert.equal(manual.markup.includes("Add attendance manually"), false);
}

// An open batch keeps its own session whatever the link says.
const draft: PaperScanBatchView = {
  id: "saved-batch",
  scheduleId: "role-1",
  status: "draft",
  imageCount: 2,
};
const resumed = open({
  slotOptions: [morning, afternoon],
  initialBatch: draft,
  initialSlotId: "morning",
});
assert.equal(resumed.capture?.slot.id, "afternoon");
assert.deepEqual(resumed.capture?.existingBatch, draft);
const review = open({
  slotOptions: [morning],
  initialBatch: { ...draft, scheduleId: "morning", status: "review" },
});
assert.ok(review.markup.includes("Review step"));
assert.equal(review.markup.includes("Photo capture step"), false);

// The page says what the tool does and what an unfinished event means.
assert.ok(single.markup.includes("Paper attendance"));
assert.ok(
  single.markup.includes(
    "Photograph the completed sheets or enter attendance by hand. Nothing is saved until you have checked it.",
  ),
);
assert.equal(single.markup.includes("hasn&#x27;t finished yet"), false);
const upcoming = open({ slotOptions: [morning], projectStatus: "upcoming" });
assert.ok(upcoming.markup.includes("This event hasn&#x27;t finished yet"));
assert.ok(
  upcoming.markup.includes(
    "hours can only be published once the session is over",
  ),
);
assert.ok(upcoming.markup.includes("Photo capture step"));
