// Shared world for the scan route fixtures. Importing it replaces the provider
// and database modules, so only fixtures run in a child process may import it.
import assert from "node:assert/strict";
import { createScanQueryFixture, type Stored } from "./scan-query.fixture";
import { mock } from "bun:test";
import { NextRequest } from "next/server";
import type {
  PaperSignupExtraction,
  PaperSignupRow,
} from "@/lib/ai/paper-signup-schema";

const QUALITY = "fictional/quality-reader";
const FAST = "fictional/fast-reader";
const batchId = "c3000000-0000-4000-8000-000000000001";
const projectId = "c3000000-0000-4000-8000-000000000002";
const userId = "c3000000-0000-4000-8000-000000000003";
const batch: Stored = {
  id: batchId,
  project_id: projectId,
  schedule_id: "oneTime",
  status: "draft",
  updated_at: "2026-09-20T00:00:00Z",
  extraction_claim_id: null,
  projects: {
    id: projectId,
    creator_id: userId,
    organization_id: null,
    can_be_managed_by_staff: false,
    title: "Fictional attendance test",
    project_timezone: "America/Los_Angeles",
    event_type: "oneTime",
    schedule: {
      oneTime: { date: "2026-09-20", startTime: "09:00", endTime: "12:00" },
    },
  },
};
const tables: Record<string, Stored[]> = {
  projects: [batch.projects as Stored],
  organization_members: [],
  project_attendance_print_sheets: [],
  project_attendance_print_rows: [],
  project_paper_scan_batches: [batch],
  project_paper_scan_rows: [],
  project_paper_scan_images: [],
  project_signups: [],
  anonymous_signups: [],
};
const writes: Array<{ table: string; operation: string }> = [];
const outputs = new Map<string, PaperSignupExtraction | Error>();
/** Photos the primary reader cannot read, so the backup has to. */
const primaryOutages = new Set<string>();
/** Milliseconds a photo's read takes, to interleave concurrent reads. */
const readDelays = new Map<string, number>();
const missingPhotos = new Set<string>();
const downloads: string[] = [];
const aiCalls: string[] = [];
const modelCalls: Array<{ model: string; path: string }> = [];
const reads: Array<{ table: string; start: number; end: number }> = [];
let readsInFlight = 0;
/** Switches and counters a scenario sets or reads while the route runs. */
const control = {
  tables,
  writes,
  reads,
  omitPrintedCandidate: false,
  failReviewSettlement: false,
  afterStaging: () => {},
  duringExtraction: () => {},
  currentUserId: userId as string | null,
  authCalls: 0,
  mostReadsInFlight: 0,
};

const Query = createScanQueryFixture(control);
const admin = {
  from: (table: string) => new Query(table),
  rpc: () => {
    throw new Error("Extraction must not publish or commit attendance");
  },
  storage: {
    from: (bucket: string) => {
      assert.equal(bucket, "paper-signup-scans");
      return {
        download: async (path: string) => {
          downloads.push(path);
          return missingPhotos.has(path)
            ? { data: null, error: { code: "unreadable" } }
            : { data: new Blob([path]), error: null };
        },
      };
    },
  },
};
mock.module("@/lib/supabase/admin", () => ({ getAdminClient: () => admin }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => {
    control.authCalls++;
    return {
      user: control.currentUserId ? { id: control.currentUserId } : null,
      error: null,
    };
  },
}));
mock.module("@/lib/ai/rate-limit", () => ({
  consumeAiQuota: async () => ({ allowed: true }),
}));
mock.module("@/lib/ai/models", () => ({
  AI_MODEL_QUALITY: QUALITY,
  AI_MODEL_FAST: FAST,
}));
mock.module("@/lib/ai/with-ai-tracking", () => ({
  prepareTrackedAiCall: ({ modelId }: { modelId: string }) => ({
    model: { modelId },
    logUsage: async () => {},
  }),
}));
mock.module("server-only", () => ({}));
mock.module("ai", () => ({
  Output: { object: () => ({}) },
  generateText: async (options: {
    model: { modelId: string };
    messages: Array<{ content: Array<{ data?: Uint8Array }> }>;
  }) => {
    const bytes = options.messages[0].content[1].data;
    const path = new TextDecoder().decode(bytes);
    aiCalls.push(path);
    modelCalls.push({ model: options.model.modelId, path });
    control.duringExtraction();
    readsInFlight += 1;
    control.mostReadsInFlight = Math.max(
      control.mostReadsInFlight,
      readsInFlight,
    );
    try {
      const delay = readDelays.get(path);
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      if (options.model.modelId === QUALITY && primaryOutages.has(path))
        throw new Error("Fictional primary reader outage");
      const output = outputs.get(path);
      if (output instanceof Error) throw output;
      assert.ok(output, `No fictional extraction for ${path}`);
      return { output, usage: { inputTokens: 1, outputTokens: 1 } };
    } finally {
      readsInFlight -= 1;
    }
  },
}));
const { POST } = await import("./route");
const field = (value: string | null) => ({ value, confidence: 1 });
function row(
  timeIn: string | null = "09:15",
  timeOut: string | null = "11:45",
): PaperSignupRow {
  return {
    sheetRowNumber: 7,
    name: field("Fictional Volunteer"),
    email: field("scan-volunteer@example.test"),
    phone: field(null),
    timeIn: field(timeIn),
    timeOut: field(timeOut),
    intervals: [{ timeIn: field(timeIn), timeOut: field(timeOut) }],
    signaturePresent: false,
    rowConfidence: 1,
    notes: "Original handwritten transcription",
  };
}
function extraction(
  rows: PaperSignupRow[],
  sheetLegible = true,
  printed: Pick<PaperSignupExtraction, "sheetCode" | "pageNumber"> = {},
): PaperSignupExtraction {
  return {
    sheetLegible,
    detectedColumns: ["Name", "Email", "In", "Out"],
    rows,
    ...printed,
  };
}
/** The model's untouched output and the hints the server stored beside it. */
function stored(staged: Stored) {
  const { reviewHints, ...transcribed } = staged.raw_extraction as Stored;
  return { reviewHints: reviewHints as Stored | undefined, transcribed };
}
/** A roster signup with an account, as the candidate query returns it. */
function signup(id: string, name: string, scheduleId = "oneTime") {
  const row = {
    id,
    project_id: projectId,
    schedule_id: scheduleId,
    status: "approved",
    user_id: `user-of-${id}`,
    anonymous_id: null,
    created_at: "2026-09-20T00:00:00Z",
    profiles: { full_name: name, email: null, phone: null },
  };
  tables.project_signups.push(row);
  return row;
}
function photo(sequence: number, output: PaperSignupExtraction | Error) {
  const image = {
    id: `photo-${sequence}`,
    batch_id: batchId,
    object_path: `${projectId}/${batchId}/photo-${sequence}.jpg`,
    content_type: "image/jpeg",
    sequence,
  };
  tables.project_paper_scan_images.push(image);
  outputs.set(image.object_path, output);
  return image;
}
async function scan() {
  return POST(
    new NextRequest("http://localhost/api/ai/scan-signup-sheet", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ batchId }),
    }),
  );
}
function assertNoCredit(existingSignups: Stored[] = []) {
  assert.deepEqual(
    tables.project_signups,
    existingSignups,
    "Scanning neither creates nor changes a signup",
  );
  assert.deepEqual(tables.anonymous_signups, []);
  assert.ok(
    writes.every((write) =>
      ["project_paper_scan_batches", "project_paper_scan_rows"].includes(
        write.table,
      ),
    ),
  );
  for (const staged of tables.project_paper_scan_rows) {
    assert.equal(staged.review_acknowledged, false);
    assert.equal(staged.identity_confirmed, false);
    assert.equal(staged.committed_signup_id, undefined);
  }
}

export {
  FAST,
  QUALITY,
  aiCalls,
  assertNoCredit,
  batch,
  batchId,
  control,
  downloads,
  extraction,
  field,
  missingPhotos,
  modelCalls,
  outputs,
  photo,
  primaryOutages,
  projectId,
  readDelays,
  reads,
  row,
  scan,
  signup,
  stored,
  tables,
  userId,
  writes,
};
export type { Stored };
