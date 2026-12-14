import { afterAll, beforeEach, expect, mock, test } from "bun:test";

type Row = Record<string, unknown>;
const project = (id: string) => ({
  id,
  title: id,
  description: "Fictional project",
});
const report = (id: string) => ({
  id,
  reason: "Synthetic",
  description: "Synthetic report",
  content_type: "project",
  status: "pending",
  updated_at: null,
  reviewed_by: null,
});
let projects: Row[];
let reports: Row[];
let replies: { projects: Row[]; reports: Row[] }[];
const flags: Row[] = [];
const reviews: Row[] = [];
const prompts: string[] = [];

mock.module("./ai-generation", () => ({
  chunkModerationItems: (items: Row[], size: number) =>
    Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
      items.slice(index * size, (index + 1) * size),
    ),
  sanitizeModerationText: (text: string) => text,
  generateModerationObject: async ({ prompt }: { prompt: string }) => {
    prompts.push(prompt);
    return replies.shift();
  },
}));
mock.module("./server/report-triage", () => ({
  saveReportTriage: async (_db: unknown, item: Row, patch: Row) => {
    if (item.id === "stale") return "stale";
    reviews.push({ id: item.id, ...patch });
    return "saved";
  },
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => {
      const query = {
        select: (columns: string) => {
          expect(columns).not.toContain("*");
          return query;
        },
        order: () => query,
        eq: () => query,
        is: () => query,
        or: () => query,
        in: async () => ({ error: null, data: [] }),
        limit: async () => ({
          error: null,
          data: table === "projects" ? projects : reports,
        }),
        insert: async (values: Row) => {
          flags.push(values);
          return { error: null };
        },
      };
      return query;
    },
  }),
}));
const { performAiModerationScan } = await import("./ai-scan-logic");
beforeEach(() => {
  projects = [];
  reports = [];
  replies = [];
  flags.length = reviews.length = prompts.length = 0;
});
afterAll(() => mock.restore());

test("model output cannot flag unrelated projects, cross batches, or apply a decision twice", async () => {
  projects = Array.from({ length: 6 }, (_, i) => project("p" + i));
  reports = [
    ...Array.from({ length: 6 }, (_, i) => report("r" + i)),
    report("stale"),
  ];
  const flag = (id: string) => ({ id, isFlagged: true, confidenceScore: 0.9 });
  const decision = (id: string) => ({
    id,
    verdict: "Synthetic",
    reasoning: "Fixture",
    recommendedStatus: "dismissed",
    recommendedPriority: "normal",
    confidenceScore: 0.5,
  });
  replies = [
    {
      projects: ["outside", "p0", "p0", "p5"].map(flag),
      reports: ["r0", "r0", "r5", "outside"].map(decision),
    },
    {
      projects: ["p1", "p5"].map(flag),
      reports: ["r1", "r5", "stale"].map(decision),
    },
  ];
  const result = await performAiModerationScan();
  expect(flags.map((row) => row.content_id)).toEqual(["p0", "p5"]);
  expect(reviews.map((row) => row.id)).toEqual(["r0", "r5"]);
  expect(reviews.map((row) => row.status)).toEqual([
    "under_review",
    "under_review",
  ]);
  expect(result.moderated).toBe(4);
  expect(JSON.stringify(result)).not.toContain("outside");
});
test("a page of already-triaged cases cannot starve the first new case", async () => {
  reports = Array.from({ length: 25 }, (_, i) => ({
    ...report("old" + i),
    resolution_notes: "[AI triage] Prior scan",
  }));
  reports.push(
    { ...report("reviewed"), reviewed_by: "moderator" },
    report("eligible"),
  );
  replies = [{ projects: [], reports: [] }];
  await performAiModerationScan();
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("eligible");
  expect(prompts[0]).not.toContain("old0");
  expect(prompts[0]).not.toContain("reviewed");
});
test("no paid model call when no report still needs triage", async () => {
  reports = [
    { ...report("old"), ai_metadata: { triagedAt: "already" } },
    { ...report("done"), status: "resolved" },
  ];
  expect((await performAiModerationScan()).moderated).toBe(0);
  expect(prompts).toEqual([]);
});
