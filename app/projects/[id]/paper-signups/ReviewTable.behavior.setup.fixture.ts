// Shared harness for the review table fixtures. Importing it replaces React
// hooks and the review Server Actions, so only fixtures run in a child process
// may import it.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import * as React from "react";
import type { BulkRowUpdate } from "./bulk-actions";
import type {
  CommitSummary,
  PaperScanBatchView,
  PaperScanRowView,
} from "./PaperSignupsClient";

// Each rendered component keeps its own hook state, as it would in React.
const storage = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
});
const stores = new Map<string, unknown[]>();
let current = { key: "ReviewTable", cursor: 0 };
let effects: Array<() => unknown> = [];
mock.module("react", () => ({
  ...React,
  useEffect: (effect: () => unknown) => {
    effects.push(effect);
  },
  useMemo: (compute: () => unknown) => compute(),
  useRef: (value: unknown) => {
    const store = stores.get(current.key) ?? [];
    stores.set(current.key, store);
    const index = current.cursor++;
    if (!(index in store)) store[index] = { current: value };
    return store[index];
  },
  useState: (initial: unknown) => {
    const store = stores.get(current.key) ?? [];
    stores.set(current.key, store);
    const index = current.cursor++;
    if (!(index in store))
      store[index] = typeof initial === "function" ? initial() : initial;
    return [
      store[index],
      (value: unknown) => {
        store[index] =
          typeof value === "function" ? value(store[index]) : value;
      },
    ];
  },
}));

const projectId = "d5000000-0000-4000-8000-000000000001";
const batchId = "d5000000-0000-4000-8000-000000000002";
const window = {
  startsAt: Date.parse("2020-09-18T09:00:00Z"),
  endsAt: Date.parse("2020-09-18T12:00:00Z"),
};
const sessionEnd = "2020-09-18T12:00:00.000Z";
// Formatted as the screen formats them, whatever space this ICU puts before AM.
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "numeric",
  minute: "2-digit",
});
const endLabel = clock.format(window.endsAt);
const sessionLabel = `${clock.format(window.startsAt)} to ${endLabel}`;

/** The durable review the mocked Server Actions read and change. */
const server: {
  status: PaperScanBatchView["status"];
  rows: PaperScanRowView[];
} = { status: "review", rows: [] };
const rowPatches: Array<Record<string, unknown>> = [];
const bulkCalls: BulkRowUpdate[][] = [];
const commits: Array<{
  rowIds: string[];
  allowOverCapacity: boolean;
  idempotencyKey: string;
}> = [];
const toasts: Array<[kind: string, message: string]> = [];
/** Switches and counters a scenario sets or reads. */
const review = {
  bulkConflicts: new Set<string>(),
  bulkError: null as string | null,
  throwOnChunk: 0,
  uncertainCommit: false,
  loseResponseAfterCommit: false,
  receiptReads: 0,
  changeAfterBulk: false,
  reloadUnavailable: false,
  commitFailures: [] as CommitSummary["failed"],
  // Rows the fake server saves without hours (no email and no signup match).
  rosterOnlyRowIds: new Set<string>(),
  reviewLoads: 0,
  discards: 0,
  batch: {
    id: batchId,
    scheduleId: "oneTime",
    status: "review",
    imageCount: 0,
  } as PaperScanBatchView,
  sessionWindow: window as typeof window | null,
};

const receipts = new Map<string, CommitSummary>();
mock.module("./actions", () => ({
  commitPaperScanBatch: async (input: (typeof commits)[number]) => {
    commits.push(input);
    const prior = receipts.get(input.idempotencyKey);
    if (prior) {
      review.receiptReads++;
      return { ...prior, success: true };
    }
    if (review.uncertainCommit) throw new Error("connection interrupted");
    const failed = new Set(
      review.commitFailures.map((failure) => failure.rowId),
    );
    for (const row of server.rows)
      if (input.rowIds.includes(row.id))
        Object.assign(
          row,
          failed.has(row.id)
            ? {
                outcome: "failed",
                outcomeDetail: review.commitFailures.find(
                  (failure) => failure.rowId === row.id,
                )!.detail,
              }
            : review.rosterOnlyRowIds.has(row.id)
              ? { outcome: "roster_only" }
              : { outcome: "signup_updated", savedAttendance: true },
        );
    const rosterOnly = input.rowIds.filter((id) =>
      review.rosterOnlyRowIds.has(id),
    ).length;
    if (
      server.rows.every(
        (row) =>
          row.decision === "exclude" ||
          ["roster_only", "signup_updated", "signup_created"].includes(
            row.outcome,
          ),
      )
    )
      server.status = "committed";
    const result = {
      success: true,
      created: 0,
      updated: input.rowIds.length - failed.size - rosterOnly,
      rosterOnly,
      reconciled: 0,
      overCapacity: 0,
      failed: review.commitFailures,
      certificatesIssued: 0,
      certificateErrors: [],
      notificationsQueued: 0,
    };
    receipts.set(input.idempotencyKey, result);
    if (review.loseResponseAfterCommit)
      throw new Error("response lost after commit");
    return result;
  },
  getPaperScanImageUrls: async () => ({
    urls: [{ imageId: "img", sequence: 0, url: "/private/fixture-image" }],
  }),
  updatePaperScanRow: async ({
    rowId,
    patch,
  }: {
    rowId: string;
    patch: { decision: PaperScanRowView["decision"] };
  }) => {
    rowPatches.push({ rowId, ...patch });
    const row = server.rows.find((entry) => entry.id === rowId)!;
    Object.assign(row, patch);
    row.reviewRevision += 1;
    return { success: true };
  },
}));
mock.module("./bulk-actions", () => ({
  bulkUpdatePaperScanRows: async ({
    updates,
  }: {
    updates: BulkRowUpdate[];
  }) => {
    bulkCalls.push(updates);
    if (review.throwOnChunk === bulkCalls.length)
      throw new Error("Request interrupted");
    if (review.bulkError) return { error: review.bulkError };
    const updated: string[] = [];
    const conflicts: string[] = [];
    for (const update of updates) {
      if (review.bulkConflicts.has(update.rowId)) {
        conflicts.push(update.rowId);
        continue;
      }
      const row = server.rows.find((entry) => entry.id === update.rowId)!;
      if (update.attendanceIntervals) {
        row.attendanceIntervals = update.attendanceIntervals;
        row.checkOutTime = update.attendanceIntervals.at(-1)!.checkOut;
      }
      if (update.timeExceptionReason)
        row.timeExceptionReason = update.timeExceptionReason;
      if (update.confirm)
        Object.assign(row, {
          reviewAcknowledged: true,
          identityConfirmed: true,
          decision: "include",
        });
      row.reviewRevision += 1;
      updated.push(update.rowId);
    }
    if (review.changeAfterBulk) server.rows[0].reviewRevision++;
    return { updated, conflicts, failed: [] };
  },
}));
mock.module("./manual-actions", () => ({
  addAttendanceReviewRow: async () => ({ rowId: "unused" }),
  combineAttendanceReviewRows: async () => ({}),
  loadAttendanceReview: async () => {
    review.reviewLoads += 1;
    if (review.reloadUnavailable) throw new Error("Reload interrupted");
    return { rows: structuredClone(server.rows), status: server.status };
  },
  loadAttendanceCandidates: async () => ({
    candidates: [{ id: "signup-renamed", name: "Registered Name" }],
  }),
}));
mock.module("sonner", () => ({
  toast: Object.fromEntries(
    ["error", "success", "warning"].map((kind) => [
      kind,
      (message: string) => toasts.push([kind, message]),
    ]),
  ),
}));

const { ReviewTable } = await import("./ReviewTable");
const { ReviewRows } = await import("./ReviewRows");
const { ReviewCombine } = await import("./ReviewCombine");
const { ReviewQuestion } = await import("./ReviewQuestion");
const { FillTimeOutDialog } = await import("./ReviewBulkDialogs");
const expandable = new Map<unknown, string>([
  [ReviewRows, "ReviewRows"],
  [ReviewCombine, "ReviewCombine"],
  [ReviewQuestion, "ReviewQuestion"],
  [FillTimeOutDialog, "FillTimeOutDialog"],
]);

let serial = 0;
/** A line read cleanly from the printed roster and not yet confirmed. */
function row(overrides: Partial<PaperScanRowView> = {}): PaperScanRowView {
  serial += 1;
  return {
    id: `row-${serial}`,
    sheetRowNumber: serial,
    imageId: "img",
    name: `Fictional Volunteer ${serial}`,
    email: null,
    phone: null,
    checkInTime: "2020-09-18T09:05:00.000Z",
    checkOutTime: "2020-09-18T11:30:00.000Z",
    signaturePresent: false,
    overallConfidence: 1,
    fieldConfidence: { name: 1, email: 0, phone: 0, timeIn: 1, timeOut: 1 },
    matchKind: "existing_signup",
    matchSignupId: `signup-${serial}`,
    matchScore: 1,
    matchReasons: ["printed_roster"],
    decision: "include",
    outcome: "pending",
    outcomeDetail: null,
    attendanceIntervals: [
      {
        checkIn: "2020-09-18T09:05:00.000Z",
        checkOut: "2020-09-18T11:30:00.000Z",
      },
    ],
    reviewAcknowledged: false,
    identityConfirmed: false,
    timeExceptionReason: null,
    reviewRevision: 0,
    hints: {
      photoNumber: 1,
      pageNumber: 1,
      printedRowNumber: serial + 10,
      printedRoster: true,
      meridiemAssumed: false,
      otherSession: false,
    },
    ...overrides,
  };
}
const confirmed = { reviewAcknowledged: true, identityConfirmed: true };
const noTimeOut = {
  fieldConfidence: { name: 1, email: 0, phone: 0, timeIn: 1, timeOut: null },
  checkOutTime: null,
  attendanceIntervals: [
    { checkIn: "2020-09-18T09:05:00.000Z", checkOut: null },
  ],
};
/** A handwritten walk-in the organizer has to look at. */
const walkIn = {
  matchKind: "none",
  matchSignupId: null,
  matchScore: null,
  matchReasons: [],
  hints: null,
};

type Element = {
  type: unknown;
  key: string | null;
  props: Record<string, unknown>;
};
let elements: Element[] = [];
const committed: CommitSummary[] = [];
let mounted = false;

function renderOnce() {
  elements = [];
  effects = [];
  const call = <P>(key: string, component: (props: P) => unknown, props: P) => {
    const outer = current;
    current = { key, cursor: 0 };
    try {
      return component(props);
    } finally {
      current = outer;
    }
  };
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object" || !("props" in value)) return;
    const element = value as Element;
    elements.push(element);
    const name = expandable.get(element.type);
    if (name)
      visit(
        call(
          `${name}:${element.key ?? ""}`,
          element.type as (props: unknown) => unknown,
          element.props,
        ),
      );
    Object.values(element.props).forEach(visit);
  };
  visit(
    call("ReviewTable", ReviewTable, {
      actorId: "fixture-organizer",
      projectId,
      batch: review.batch,
      initialRows: structuredClone(server.rows),
      timezone: "UTC",
      window: review.sessionWindow,
      sessionPublished: false,
      discarding: false,
      onDiscard: () => {
        review.discards += 1;
      },
      onCommitted: (summary: CommitSummary) => {
        committed.push(summary);
      },
    }),
  );
}
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Render; on the first render also run mount effects and their loads. */
async function render() {
  renderOnce();
  if (mounted) return;
  mounted = true;
  for (const effect of effects) effect();
  await settle();
  renderOnce();
}
/** Run a handler to completion, then show the resulting screen. */
async function act(handler: unknown, ...args: unknown[]) {
  assert.equal(typeof handler, "function", "Missing handler");
  await (handler as (...values: unknown[]) => unknown)(...args);
  await settle();
  await render();
}

const text = (element: Element) =>
  [element.props.children]
    .flat(3)
    .filter((child) => typeof child === "string" || typeof child === "number")
    .join("");
const find = (predicate: (element: Element) => boolean) =>
  elements.find(predicate);
function button(label: string) {
  const element = find(
    (entry) =>
      typeof entry.props.onClick === "function" && text(entry) === label,
  );
  assert.ok(element, `Missing button "${label}"`);
  return element.props as { onClick: () => unknown; disabled?: boolean };
}
const hasButton = (label: string) =>
  elements.some(
    (entry) =>
      typeof entry.props.onClick === "function" && text(entry) === label,
  );
const labelled = (label: string) =>
  find((entry) => entry.props["aria-label"] === label)?.props as
    { onClick: () => unknown; disabled?: boolean } | undefined;
const hasText = (value: string) =>
  elements.some((entry) => text(entry).includes(value));
/** Lines on screen as [location, bucket]. */
function lines() {
  return elements
    .filter((entry) => "data-bucket" in entry.props)
    .map((entry) => {
      const inner: Element[] = [];
      const walk = (value: unknown) => {
        if (Array.isArray(value)) return value.forEach(walk);
        if (!value || typeof value !== "object" || !("props" in value)) return;
        inner.push(value as Element);
        Object.values((value as Element).props).forEach(walk);
      };
      walk(entry.props.children);
      return {
        bucket: entry.props["data-bucket"] as string,
        text: inner.map(text),
        labels: inner.flatMap((item) =>
          typeof item.props["aria-label"] === "string"
            ? [item.props["aria-label"]]
            : [],
        ),
      };
    });
}
const dialog = (name: string) =>
  find((entry) => expandable.get(entry.type) === name)!.props as Record<
    string,
    unknown
  >;
const discardDisabled = () => button("Discard draft").disabled;
/** Forget all hook state, as if the review had been opened afresh. */
function remount() {
  stores.clear();
  mounted = false;
}
/** Every element on screen after the last render. */
const all = () => elements;

export {
  act,
  all,
  bulkCalls,
  button,
  commits,
  committed,
  confirmed,
  dialog,
  discardDisabled,
  endLabel,
  find,
  hasButton,
  hasText,
  labelled,
  lines,
  noTimeOut,
  remount,
  render,
  review,
  row,
  rowPatches,
  server,
  sessionEnd,
  sessionLabel,
  text,
  toasts,
  walkIn,
};
export type { Element };
