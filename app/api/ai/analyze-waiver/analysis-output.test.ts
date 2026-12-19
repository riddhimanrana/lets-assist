import { beforeEach, expect, mock, test } from "bun:test";
import { PDFDocument } from "pdf-lib";
import { NextRequest } from "next/server";

// Captured from the original route using this one-page synthetic PDF and
// the fixed extraction and model responses below. Coordinates are PDF points.
const widget = {
  pageIndex: 0,
  signerRole: "volunteer",
  required: true,
  notes: "Detected from embedded PDF form widget",
};
const signatureField = {
  ...widget,
  fieldType: "signature",
  label: "Signature",
  boundingBox: { x: 30, y: 510, width: 200, height: 24 },
};
const placements = {
  structured: [
    { ...signatureField, label: "Volunteer signature" },
    {
      ...widget,
      fieldType: "name",
      label: "Printed Name",
      boundingBox: { x: 30, y: 430, width: 200, height: 24 },
    },
    {
      ...widget,
      fieldType: "date",
      label: "Date",
      required: false,
      boundingBox: { x: 30, y: 360, width: 125, height: 24 },
    },
  ],
  vision: [
    {
      fieldType: "date",
      label: "Date",
      signerRole: "volunteer",
      pageIndex: 0,
      boundingBox: { x: 120, y: 696, width: 120, height: 24 },
      required: true,
      notes:
        "Vision fallback placement | Unanchored vision fallback placement (review recommended)",
    },
  ],
  partial: [signatureField],
};

let scenario: "structured" | "vision" | "partial" = "structured";
const calls: string[] = [];
const usage: string[] = [];
const volunteer = { roleKey: "volunteer", label: "Volunteer", required: true };
const rect = { x: 30, y: 510, width: 200, height: 24 };
const signature = {
  id: "line-1",
  pageIndex: 0,
  rect,
  typeHint: "signature",
  source: "underscore",
  nearbyLabelTypes: ["signature"],
  nearbyLabelIds: [],
  score: 0.9,
};

mock.module("server-only", () => ({}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: { id: "fixture-reader" } }),
}));
mock.module("@/lib/ai/analyze-waiver-rate-limit", () => ({
  buildAnalyzeWaiverQuotaIdentity: () => ({
    expectedContentDigest: null,
    requestKey: "fixture",
    requestFingerprint: "fixture",
  }),
  consumeAnalyzeWaiverQuota: async () => ({ allowed: true, replayed: false }),
}));
mock.module("@/lib/waiver/pdf-text-extract", () => ({
  extractPdfTextWithPositions: async () => ({
    success: true,
    textItems: [],
    boxes: [],
  }),
}));
mock.module("@/lib/waiver/label-detection", () => ({
  findLabels: () =>
    scenario === "vision"
      ? [
          {
            id: "date-label",
            text: "Date",
            normalizedText: "date",
            pageIndex: 0,
            type: "date",
            confidence: 1,
            rect: { x: 40, y: 696, width: 64, height: 18 },
          },
        ]
      : [],
}));
mock.module("@/lib/waiver/candidate-detection", () => ({
  detectCandidateAreas: () => (scenario === "structured" ? [signature] : []),
}));
mock.module("@/lib/waiver/pdf-field-detect", () => ({
  detectPdfWidgets: async () => ({
    success: true,
    fields:
      scenario === "vision"
        ? []
        : [
            {
              fieldName: "signature",
              fieldType: "text",
              pageIndex: 0,
              rect,
              required: true,
            },
            ...(scenario === "structured"
              ? [
                  {
                    fieldName: "printed_name",
                    fieldType: "text",
                    pageIndex: 0,
                    rect: { ...rect, y: 430 },
                    required: true,
                  },
                  {
                    fieldName: "date",
                    fieldType: "text",
                    pageIndex: 0,
                    rect: { ...rect, y: 360, width: 125 },
                  },
                ]
              : []),
          ],
  }),
}));
mock.module("@/lib/ai/models", () => ({
  AI_MODEL_FAST: "mock/standard",
  AI_MODEL_FALLBACK_CHAIN: ["mock/standard", "mock/flash-lite"],
}));
mock.module("@/lib/ai/with-ai-tracking", () => ({
  prepareTrackedAiCall: ({
    context,
    modelId,
  }: {
    context: { feature: string; scope: string; userId: string };
    modelId: string;
  }) => {
    expect(context.userId).toBe("fixture-reader");
    expect(context.scope).toBe("platform");
    const name = context.feature;
    return {
      model: modelId,
      gatewayOptions: { feature: name },
      logUsage: async ({
        promptTokens,
        completionTokens,
      }: {
        promptTokens: number;
        completionTokens: number;
      }) => {
        expect([promptTokens, completionTokens]).toEqual([42, 9]);
        usage.push(name);
      },
    };
  },
}));
mock.module("ai", () => ({
  Output: { object: (options: unknown) => options },
  generateText: async ({
    model,
    providerOptions,
    messages,
  }: {
    model: string;
    providerOptions: { gateway: { feature: string } };
    messages: Array<{ content: Array<{ type: string; mediaType?: string }> }>;
  }) => {
    const name = providerOptions.gateway.feature;
    calls.push(name + "@" + model);
    expect(
      messages[0].content.map((part) => part.mediaType ?? part.type),
    ).toEqual(["text", "application/pdf"]);
    const usage = { inputTokens: 42, outputTokens: 9 };
    if (name === "waiver-analysis")
      return {
        usage,
        output: {
          pageCount: 99,
          signerRoles: [volunteer],
          summary: "Fictional event.",
          recommendations: ["Review each signature."],
          selectedFields:
            scenario !== "structured"
              ? []
              : ["line-1", "unknown"].map((id) => ({
                  candidateId: id,
                  fieldType: "signature",
                  label: "Volunteer signature",
                  signerRole: "Volunteer",
                  required: true,
                })),
        },
      };
    if (scenario === "partial") throw new Error("simulated provider failure");
    return {
      usage,
      output: {
        fields: [
          {
            fieldType: "date",
            label: "Date",
            signerRole: "Volunteer",
            pageIndex: 1,
            required: true,
            confidence: 0.95,
            normalizedBoxTopLeft: { x: 0.2, y: 0.1, width: 0.2, height: 0.03 },
          },
          {
            fieldType: "text",
            label: "Unsupported",
            signerRole: "volunteer",
            pageIndex: 0,
            required: false,
            confidence: 0.1,
            normalizedBoxTopLeft: { x: 0.1, y: 0.4, width: 0.4, height: 0.02 },
          },
        ],
      },
    };
  },
}));
const { POST } = await import("./route");
beforeEach(() => {
  calls.length = 0;
  usage.length = 0;
});
for (const mode of ["structured", "vision", "partial"] as const) {
  test(`waiver analysis preserves ${mode} field placement and provider accounting`, async () => {
    scenario = mode;
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]);
    const form = new FormData();
    form.append(
      "file",
      new File([new Uint8Array(await pdf.save())], "example.pdf", {
        type: "application/pdf",
      }),
    );
    form.set("includeDiagnostics", "true");
    form.set(
      "model",
      mode === "structured" ? "not-allowed" : "mock/flash-lite",
    );
    if (mode === "vision") form.set("strictHallucinationGuard", "false");
    const request = new NextRequest("http://localhost/api/ai/analyze-waiver", {
      method: "POST",
    });
    Object.defineProperty(request, "formData", { value: async () => form });
    const response = await POST(request);
    const result = await response.json();
    expect(response.status).toBe(200);
    const model = mode === "structured" ? "mock/standard" : "mock/flash-lite";
    const features = ["waiver-analysis"];
    if (mode !== "structured") features.push("waiver-analysis-vision-fallback");
    expect(calls).toEqual(features.map((name) => name + "@" + model));
    expect(usage).toEqual(mode === "partial" ? features.slice(0, 1) : features);
    expect(result.success).toBe(true);
    const { diagnostics, ...analysis } = result.analysis;
    expect(analysis).toEqual({
      pageCount: 1,
      pageDimensions: [{ pageIndex: 0, width: 600, height: 800 }],
      signerRoles: [volunteer],
      fields: placements[mode],
      summary: "Fictional event.",
      recommendations: ["Review each signature."],
    });
    expect(diagnostics).toMatchObject({
      modelUsed: model,
      modelRequestedAccepted: mode !== "structured",
      visionFallbackTriggered: mode !== "structured",
      visionFieldsRaw: mode === "vision" ? 2 : 0,
      visionFieldsAfterConfidence: mode === "vision" ? 1 : 0,
      finalFieldCount: placements[mode].length,
      aiSelectedFieldCount: mode === "structured" ? 2 : 0,
      aiMappedFieldCount: mode === "structured" ? 1 : 0,
    });
  });
}
