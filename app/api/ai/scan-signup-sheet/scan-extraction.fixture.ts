// Run in a child process so provider mocks cannot leak into other unit suites.
import assert from "node:assert/strict";
import { mock } from "bun:test";
import type { PaperSignupExtraction } from "@/lib/ai/paper-signup-schema";

const QUALITY = "fictional/quality-reader";
const FAST = "fictional/fast-reader";

type Call = {
  model: string;
  providerOptions: Record<string, unknown>;
  temperature: number;
  maxRetries: number;
  timeout: number;
  mediaType: string;
};
const calls: Call[] = [];
const usage: Array<{ model: string; success: boolean }> = [];
/** What each model returns: an extraction, any other output, or an error. */
const outputs = new Map<string, unknown>();
let afterCall: (() => void) | null = null;

mock.module("server-only", () => ({}));
mock.module("@/lib/ai/models", () => ({
  AI_MODEL_QUALITY: QUALITY,
  AI_MODEL_FAST: FAST,
}));
mock.module("@/lib/ai/with-ai-tracking", () => ({
  prepareTrackedAiCall: ({ modelId }: { modelId: string }) => ({
    model: { modelId },
    telemetry: { isEnabled: false },
    gatewayOptions: { user: "fictional-user" },
    logUsage: async ({ success }: { success: boolean }) => {
      usage.push({ model: modelId, success });
    },
  }),
}));
mock.module("@/lib/safe-console", () => ({
  safeConsole: { error() {}, warn() {}, log() {}, info() {} },
}));
mock.module("ai", () => ({
  Output: { object: () => ({}) },
  generateText: async (options: {
    model: { modelId: string };
    providerOptions: Record<string, unknown>;
    temperature: number;
    maxRetries: number;
    timeout: number;
    messages: Array<{ content: Array<{ mediaType?: string }> }>;
  }) => {
    calls.push({
      model: options.model.modelId,
      providerOptions: options.providerOptions,
      temperature: options.temperature,
      maxRetries: options.maxRetries,
      timeout: options.timeout,
      mediaType: options.messages[0].content[1].mediaType ?? "",
    });
    afterCall?.();
    const output = outputs.get(options.model.modelId);
    if (output instanceof Error) throw output;
    return { output, usage: { inputTokens: 1, outputTokens: 1 } };
  },
}));
const { extractImage, mapInOrder } = await import("./scan-extraction");

const field = (value: string | null) => ({ value, confidence: value ? 1 : 0 });
function extraction(
  overrides: Partial<PaperSignupExtraction> = {},
): PaperSignupExtraction {
  return {
    sheetLegible: true,
    detectedColumns: ["Name", "Time in", "Time out"],
    rows: [
      {
        sheetRowNumber: 1,
        name: field("Fictional Volunteer"),
        email: field(null),
        phone: field(null),
        timeIn: field("9:05"),
        timeOut: field("11:45"),
        signaturePresent: false,
        rowConfidence: 1,
      },
    ],
    ...overrides,
  };
}
const read = (deadlineMs = Date.now() + 60_000) =>
  extractImage({
    prompt: "Fictional prompt",
    imageBytes: new Uint8Array([1, 2, 3]),
    mediaType: "image/jpeg",
    userId: "fictional-user",
    organizationId: undefined,
    deadlineMs,
  });
const models = () => calls.map((call) => call.model);

const scenario = process.argv[2];
if (scenario === "map-in-order") {
  const started: number[] = [];
  let inFlight = 0;
  let mostInFlight = 0;
  const items = Array.from({ length: 10 }, (_, index) => `page-${index}`);
  const results = await mapInOrder(items, 3, async (item, index) => {
    started.push(index);
    inFlight += 1;
    mostInFlight = Math.max(mostInFlight, inFlight);
    // Earlier pages take longer, so they finish after later ones.
    await new Promise((resolve) => setTimeout(resolve, (10 - index) * 4));
    inFlight -= 1;
    return `${item}:${index}`;
  });
  assert.deepEqual(
    results,
    items.map((item, index) => `${item}:${index}`),
    "Results stay in item order whatever order the work finishes in",
  );
  assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(mostInFlight, 3, "Never more than the allowed pages at once");

  // More runners than items, and a nonsensical concurrency, both still work.
  assert.deepEqual(await mapInOrder([1, 2], 8, async (n) => n * 2), [2, 4]);
  let serial = 0;
  let mostSerial = 0;
  assert.deepEqual(
    await mapInOrder([1, 2, 3], 0, async (n) => {
      serial += 1;
      mostSerial = Math.max(mostSerial, serial);
      await Promise.resolve();
      serial -= 1;
      return n + 1;
    }),
    [2, 3, 4],
  );
  assert.equal(mostSerial, 1);

  let touched = 0;
  assert.deepEqual(
    await mapInOrder([], 4, async () => {
      touched += 1;
    }),
    [],
  );
  assert.equal(touched, 0);

  // A null result keeps its place, as a page that could not be downloaded.
  assert.deepEqual(
    await mapInOrder(["a", "b", "c"], 2, async (item) =>
      item === "b" ? null : item,
    ),
    ["a", null, "c"],
  );
  await assert.rejects(
    mapInOrder([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error("Fictional read failure");
      return n;
    }),
    /Fictional read failure/,
  );
} else if (scenario === "primary-first") {
  // A shaky but well-formed read is the reviewer's to judge, not a retry.
  const shaky = extraction({ sheetLegible: false });
  shaky.rows[0].rowConfidence = 0.1;
  shaky.rows[0].name.confidence = 0.2;
  outputs.set(QUALITY, shaky);
  outputs.set(FAST, extraction());
  assert.deepEqual(await read(), {
    extraction: shaky,
    modelId: QUALITY,
    modelsTried: [QUALITY],
  });
  assert.deepEqual(models(), [QUALITY]);
  const [call] = calls;
  assert.deepEqual(call.providerOptions, {
    gateway: { user: "fictional-user" },
    google: { thinkingConfig: { thinkingLevel: "low" } },
  });
  assert.equal(call.temperature, 0);
  assert.equal(call.maxRetries, 0, "The model ladder is the only retry");
  assert.ok(call.timeout > 0 && call.timeout <= 75_000);
  assert.equal(call.mediaType, "image/jpeg");
  assert.deepEqual(usage, [{ model: QUALITY, success: true }]);
} else if (scenario === "fallback") {
  outputs.set(QUALITY, new Error("Fictional primary reader outage"));
  outputs.set(FAST, extraction());
  assert.deepEqual(await read(), {
    extraction: extraction(),
    modelId: FAST,
    modelsTried: [QUALITY, FAST],
  });
  assert.deepEqual(models(), [QUALITY, FAST]);
  assert.deepEqual(
    calls[1].providerOptions,
    { gateway: { user: "fictional-user" } },
    "Only the primary reader receives its thinking setting",
  );
  assert.deepEqual(usage, [
    { model: QUALITY, success: false },
    { model: FAST, success: true },
  ]);
} else if (scenario === "invalid-output") {
  // Output that breaks the contract is treated like a failed read.
  outputs.set(QUALITY, { sheetLegible: true, rows: "not rows" });
  outputs.set(FAST, extraction());
  const attempt = await read();
  assert.equal(attempt.modelId, FAST);
  assert.deepEqual(attempt.modelsTried, [QUALITY, FAST]);
  assert.deepEqual(attempt.extraction, extraction());
} else if (scenario === "both-fail") {
  outputs.set(QUALITY, new Error("Fictional primary reader outage"));
  outputs.set(FAST, undefined);
  assert.deepEqual(await read(), {
    extraction: null,
    modelId: null,
    modelsTried: [QUALITY, FAST],
  });
  assert.deepEqual(models(), [QUALITY, FAST], "Each reader is tried once");
} else if (scenario === "deadline") {
  outputs.set(QUALITY, extraction());
  outputs.set(FAST, extraction());
  assert.deepEqual(await read(Date.now() - 1), {
    extraction: null,
    modelId: null,
    modelsTried: [],
  });
  assert.deepEqual(models(), [], "No model is called once the budget is spent");

  // The budget runs out while the primary reader is failing.
  outputs.set(QUALITY, new Error("Fictional primary reader outage"));
  const deadline = Date.now() + 40;
  afterCall = () => {
    const until = deadline + 5;
    while (Date.now() < until);
  };
  assert.deepEqual(await read(deadline), {
    extraction: null,
    modelId: null,
    modelsTried: [QUALITY],
  });
  assert.deepEqual(models(), [QUALITY]);
  assert.ok(calls[0].timeout <= 40, "A call never outlives the route budget");
} else {
  throw new Error(`Unknown scenario: ${scenario}`);
}
