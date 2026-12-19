import { safeConsole } from "@/lib/safe-console";
import { createHash } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { PDFDocument } from "pdf-lib";
import {
  buildAnalyzeWaiverQuotaIdentity,
  consumeAnalyzeWaiverQuota,
} from "@/lib/ai/analyze-waiver-rate-limit";
import { getRequestIp } from "@/lib/ai/parse-project-rate-limit-config";
import { analyzeDocument } from "@/lib/waiver/analysis/analyze-document";
import { DEFAULT_STRICT_HALLUCINATION_GUARD } from "@/lib/waiver/analysis/contract";
export type {
  AnalyzeWaiverNormalizedField,
  AnalyzeWaiverPageDimension,
  SelectableCandidate,
} from "@/lib/waiver/analysis/contract";

export async function POST(request: NextRequest) {
  try {
    // E2E Test Auth Bypass: Only enabled in non-production when ENABLE_E2E_AUTH_BYPASS is set
    const isE2EBypassEnabled =
      process.env.NODE_ENV !== "production" &&
      process.env.ENABLE_E2E_AUTH_BYPASS === "true";
    let posthogDistinctId: string | undefined;
    let expectedContentDigest: string | null = null;

    if (!isE2EBypassEnabled) {
      const authResult = await getAuthUser({ sensitive: true });
      if (authResult.error && !isAuthSessionMissingError(authResult.error)) {
        return NextResponse.json(
          {
            error:
              "Waiver analysis is temporarily unavailable. Please try again.",
          },
          { status: 503 },
        );
      }
      if (!authResult.user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      posthogDistinctId = authResult.user.id;
      const quotaIdentity = buildAnalyzeWaiverQuotaIdentity(
        authResult.user.id,
        request.headers,
      );
      expectedContentDigest = quotaIdentity.expectedContentDigest;

      let quota: Awaited<ReturnType<typeof consumeAnalyzeWaiverQuota>>;
      try {
        quota = await consumeAnalyzeWaiverQuota({
          userId: authResult.user.id,
          requestIp: getRequestIp(request.headers),
          requestKey: quotaIdentity.requestKey,
          requestFingerprint: quotaIdentity.requestFingerprint,
        });
      } catch (rateLimitError) {
        safeConsole.error("Waiver analysis rate-limit check failed", {
          errorClass:
            rateLimitError instanceof Error
              ? rateLimitError.name
              : "unknown_error",
        });
        return NextResponse.json(
          {
            error:
              "Waiver analysis is temporarily unavailable. Please try again.",
          },
          { status: 503 },
        );
      }

      if (!quota.allowed) {
        const retryAfterSeconds = Math.max(
          Math.ceil((new Date(quota.resetAt).getTime() - Date.now()) / 1_000),
          1,
        );
        return NextResponse.json(
          {
            error: "Too many waiver-analysis requests. Please try again later.",
          },
          {
            status: 429,
            headers: { "Retry-After": retryAfterSeconds.toString() },
          },
        );
      }

      if (quota.replayed && !quota.recovered) {
        return NextResponse.json(
          { error: "This waiver-analysis request was already accepted." },
          { status: 409 },
        );
      }
    }

    const MAX_PDF_BYTES = 20 * 1024 * 1024; // 20MB

    const formData = await request.formData();
    const fileValue = formData.get("file");
    const includeDiagnostics = formData.get("includeDiagnostics") === "true";
    const strictHallucinationGuardRaw = formData.get(
      "strictHallucinationGuard",
    );
    const requestedModelRaw = formData.get("model");
    const requestedModel =
      typeof requestedModelRaw === "string" ? requestedModelRaw.trim() : "";
    const strictHallucinationGuard =
      strictHallucinationGuardRaw === null
        ? DEFAULT_STRICT_HALLUCINATION_GUARD
        : String(strictHallucinationGuardRaw).toLowerCase() !== "false";

    if (!(fileValue instanceof File)) {
      return NextResponse.json({ error: "No file provided" }, { status: 400 });
    }

    const file = fileValue;

    if (file.size <= 0) {
      return NextResponse.json(
        { error: "Empty file provided" },
        { status: 400 },
      );
    }

    if (file.size > MAX_PDF_BYTES) {
      return NextResponse.json(
        {
          error: `PDF too large. Max size is ${Math.round(MAX_PDF_BYTES / (1024 * 1024))}MB.`,
        },
        { status: 413 },
      );
    }

    const looksLikePdfByName =
      typeof file.name === "string" && file.name.toLowerCase().endsWith(".pdf");
    const looksLikePdfByMime = file.type === "application/pdf";

    if (!looksLikePdfByMime && !looksLikePdfByName) {
      return NextResponse.json(
        { error: "File must be a PDF" },
        { status: 400 },
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const pdfBytes = Buffer.from(arrayBuffer);
    if (
      expectedContentDigest &&
      createHash("sha256").update(pdfBytes).digest("hex") !==
        expectedContentDigest
    ) {
      return NextResponse.json(
        { error: "Uploaded PDF did not match request metadata" },
        { status: 400 },
      );
    }

    let pdfDoc: PDFDocument;
    try {
      pdfDoc = await PDFDocument.load(arrayBuffer, { ignoreEncryption: true });
    } catch {
      return NextResponse.json(
        { error: "Invalid or corrupted PDF" },
        { status: 400 },
      );
    }
    const pages = pdfDoc.getPages();

    const pageDimensions = pages.map((page, index) => ({
      pageIndex: index,
      width: page.getWidth(),
      height: page.getHeight(),
    }));
    const pageCount = pageDimensions.length;

    if (pageCount === 0) {
      return NextResponse.json(
        { error: "Unable to read PDF pages" },
        { status: 400 },
      );
    }

    const analysis = await analyzeDocument({
      file,
      pdfBytes,
      pageDimensions,
      posthogDistinctId,
      includeDiagnostics,
      strictHallucinationGuard,
      requestedModel,
    });
    return NextResponse.json({ success: true, analysis });
  } catch (error) {
    safeConsole.error("AI waiver analysis failed", {
      errorClass: error instanceof Error ? error.name : "unknown_error",
    });
    return NextResponse.json(
      {
        error: "Failed to analyze waiver",
      },
      { status: 500 },
    );
  }
}
