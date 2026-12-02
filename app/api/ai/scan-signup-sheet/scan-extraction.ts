import { generateText, Output } from "ai";
import { safeConsole } from "@/lib/safe-console";
import { prepareTrackedAiCall } from "@/lib/ai/with-ai-tracking";
import { AI_MODEL_FAST, AI_MODEL_QUALITY } from "@/lib/ai/models";
import {
  paperSignupExtractionSchema,
  type PaperSignupExtraction,
} from "@/lib/ai/paper-signup-schema";

/**
 * Attendance sheets are read by the QUALITY tier first. A full page is 25
 * dense lines where most cells are a two- or three-digit handwritten time, and
 * a time credited to the wrong line is an error an organizer is unlikely to
 * catch. Measured on generated 25-line pages (2026-11-30): QUALITY at a low
 * thinking level transcribed every line correctly in about 18 seconds and
 * $0.045 a page; FAST misread or misplaced roughly one time in twenty and
 * transcribed crossed-out times. FAST stays as the availability fallback, and
 * a page it had to read is flagged for the organizer.
 */
const PAPER_SCAN_MODELS = [AI_MODEL_QUALITY, AI_MODEL_FAST] as const;

const MAX_OUTPUT_TOKENS = 16000;
const MODEL_CALL_TIMEOUT_MS = 75 * 1000;
/** Transcription needs care, not long deliberation; this halves the latency. */
const QUALITY_PROVIDER_OPTIONS = {
  google: { thinkingConfig: { thinkingLevel: "low" } },
} as const;

interface ExtractionAttempt {
  extraction: PaperSignupExtraction | null;
  modelId: string | null;
  modelsTried: string[];
}

async function extractImageWithModel(options: {
  modelId: string;
  prompt: string;
  imageBytes: Uint8Array;
  mediaType: string;
  userId: string;
  organizationId: string | undefined;
  deadlineMs: number;
}): Promise<PaperSignupExtraction | null> {
  const tracked = prepareTrackedAiCall({
    context: {
      scope: "platform",
      userId: options.userId,
      organizationId: options.organizationId,
      feature: "paper-signup-scan",
    },
    modelId: options.modelId,
  });

  const startedAt = Date.now();
  try {
    const remainingMs = options.deadlineMs - startedAt;
    if (remainingMs <= 0) return null;

    const result = await generateText({
      model: tracked.model,
      experimental_telemetry: tracked.telemetry,
      providerOptions: {
        gateway: tracked.gatewayOptions,
        ...(options.modelId === AI_MODEL_QUALITY
          ? QUALITY_PROVIDER_OPTIONS
          : {}),
      },
      output: Output.object({ schema: paperSignupExtractionSchema }),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: options.prompt },
            {
              type: "file",
              data: options.imageBytes,
              mediaType: options.mediaType,
            },
          ],
        },
      ],
      temperature: 0,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      // The model ladder already supplies an availability fallback. Disabling
      // hidden SDK retries keeps a ten-page scan inside the route budget, and
      // the per-call timeout prevents one provider request from stranding the
      // durable batch in `extracting` until its lease expires.
      maxRetries: 0,
      timeout: Math.min(MODEL_CALL_TIMEOUT_MS, remainingMs),
    });

    await tracked.logUsage({
      promptTokens: result.usage?.inputTokens,
      completionTokens: result.usage?.outputTokens,
      latencyMs: Date.now() - startedAt,
      success: true,
    });

    const parsed = paperSignupExtractionSchema.safeParse(result.output);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    safeConsole.error(
      "Application diagnostic from app/api/ai/scan-signup-sheet/route",
      `Paper scan extraction failed on ${options.modelId}:`,
      error instanceof Error ? `${error.name}: ${error.message}` : error,
    );
    await tracked.logUsage({
      latencyMs: Date.now() - startedAt,
      success: false,
      errorMessage: error instanceof Error ? error.name : "unknown",
    });
    return null;
  }
}

/**
 * The first model that returns a valid transcription wins. A model that errors
 * or times out falls through to the next, so one bad model id degrades
 * accuracy for that page, never availability.
 */
export async function extractImage(options: {
  prompt: string;
  imageBytes: Uint8Array;
  mediaType: string;
  userId: string;
  organizationId: string | undefined;
  deadlineMs: number;
}): Promise<ExtractionAttempt> {
  const modelsTried: string[] = [];
  for (const modelId of PAPER_SCAN_MODELS) {
    if (Date.now() >= options.deadlineMs) break;
    modelsTried.push(modelId);
    const extraction = await extractImageWithModel({ ...options, modelId });
    if (extraction) return { extraction, modelId, modelsTried };
  }
  return { extraction: null, modelId: null, modelsTried };
}

/** Run `work` over `items` a few at a time, returning results in item order. */
export async function mapInOrder<T, R>(
  items: readonly T[],
  concurrency: number,
  work: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await work(items[index], index);
      }
    },
  );
  await Promise.all(runners);
  return results;
}
