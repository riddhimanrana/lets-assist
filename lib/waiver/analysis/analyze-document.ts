import "server-only";
import { safeConsole } from "@/lib/safe-console";
import { extractPdfTextWithPositions } from "@/lib/waiver/pdf-text-extract";
import { findLabels } from "@/lib/waiver/label-detection";
import { detectCandidateAreas } from "@/lib/waiver/candidate-detection";
import { detectPdfWidgets } from "@/lib/waiver/pdf-field-detect";
import * as detection from "@/lib/waiver/detection-backfill";
import { AI_MODEL_FAST, AI_MODEL_FALLBACK_CHAIN } from "@/lib/ai/models";
import type { PageDimension, SelectableCandidate } from "./contract";
import { classifyCandidates, locateFields } from "./provider";
import {
  stabilizeVisionFallbackFields,
  pruneFieldsByLabelCoverage,
  ensurePageCoverageForLabels,
} from "./coverage";
import {
  safeNumber,
  normalizeFieldsForOverlay,
  buildFallbackFieldsFromCandidates,
  buildSelectableCandidates,
  mapSelectionsToFields,
  mapWidgetsToFields,
  mapVisionFallbackFields,
  mergeFieldsPreferWidgets,
  normalizeSignerRoles,
} from "./fields";

const DEFAULT_AI_MODEL = AI_MODEL_FAST;
const ALLOWED_AI_MODELS = new Set<string>(AI_MODEL_FALLBACK_CHAIN);

export async function analyzeDocument({
  file,
  pdfBytes,
  pageDimensions,
  posthogDistinctId,
  includeDiagnostics,
  strictHallucinationGuard,
  requestedModel,
}: {
  file: File;
  pdfBytes: Buffer;
  pageDimensions: PageDimension[];
  posthogDistinctId?: string;
  includeDiagnostics: boolean;
  strictHallucinationGuard: boolean;
  requestedModel: string;
}) {
  const pageCount = pageDimensions.length;
  const selectedModel = ALLOWED_AI_MODELS.has(requestedModel)
    ? requestedModel
    : DEFAULT_AI_MODEL;
  const isLiteModel = selectedModel.includes("flash-lite");

  // PDF.js may detach its input buffer. Keep the upload intact for the provider.
  const pdfData = new Uint8Array(pdfBytes);
  // Step 1: Extract text with coordinates
  const textExtraction = await extractPdfTextWithPositions(pdfData);
  const textItems = textExtraction.success ? textExtraction.textItems : [];

  // Step 2: Detect labels (signature, date, name, etc.)
  const labels = findLabels(textItems);

  // Step 3: Detect candidate writable areas
  const candidates = detectCandidateAreas(textItems, labels);

  // Step 4: Detect AcroForm widgets (if any) - pass File directly
  const widgetDetection = await detectPdfWidgets(file);
  const widgets = widgetDetection.success ? widgetDetection.fields : [];

  // Build unified selectable candidates (widgets first, then inferred line/box candidates)
  const checkboxes = detection.detectPdfCheckboxes(textExtraction);
  const selectableCandidates: SelectableCandidate[] = [
    ...buildSelectableCandidates(candidates, widgets),
    ...detection.checkboxSelectableCandidates(checkboxes),
  ];
  const fieldCoverageLabels = detection.coverageLabels(labels, checkboxes);

  const diagnostics = {
    includeDiagnostics,
    strictHallucinationGuard,
    modelRequested: requestedModel || DEFAULT_AI_MODEL,
    modelUsed: selectedModel,
    modelRequestedAccepted: ALLOWED_AI_MODELS.has(requestedModel),
    pageCount,
    textItemsCount: textItems.length,
    labelCount: labels.length,
    candidateCount: selectableCandidates.length,
    widgetCount: widgets.length,
    aiSelectedFieldCount: 0,
    aiMappedFieldCount: 0,
    visionFallbackTriggered: false,
    visionFieldsRaw: 0,
    visionFieldsAfterConfidence: 0,
    visionFieldsAnchored: 0,
    visionFieldsRejected: 0,
    visionFieldsRejectedLowSignal: 0,
    visionFieldsRejectedOversize: 0,
    visionFieldsKeptUnanchored: 0,
    finalFieldCount: 0,
  };

  const input = {
    pageDimensions,
    labels,
    selectableCandidates,
    pdfBytes,
    selectedModel,
    posthogDistinctId,
  };
  const structured = await classifyCandidates({ ...input, textItems, widgets });
  // map AI selections from unified candidates, then merge with deterministic widget extraction.
  const aiFields = mapSelectionsToFields(
    structured.selectedFields,
    selectableCandidates,
  );
  const widgetFields = mapWidgetsToFields(widgets);
  diagnostics.aiSelectedFieldCount = structured.selectedFields.length;
  diagnostics.aiMappedFieldCount = aiFields.length;
  const mergedFields = mergeFieldsPreferWidgets(widgetFields, aiFields);
  let normalizedFields = normalizeFieldsForOverlay(
    mergedFields,
    pageDimensions,
    pageCount,
  );
  let normalizedSignerRoles = normalizeSignerRoles(structured.signerRoles);
  const defaultSignerRole = normalizedSignerRoles[0]?.roleKey ?? "volunteer";

  const hasParentGuardianSignals = labels.some(
    (label) => label.type === "parent_guardian",
  );
  const hasContactSignals = labels.some(
    (label) => label.type === "email" || label.type === "phone",
  );
  const targetMinimumFields = Math.min(
    Math.max(selectableCandidates.length, 3),
    10,
  );
  const underDetected =
    normalizedFields.length <
      Math.max(3, Math.floor(targetMinimumFields * 0.5)) ||
    (hasParentGuardianSignals && normalizedSignerRoles.length < 2) ||
    (hasContactSignals &&
      !normalizedFields.some(
        (field) => field.fieldType === "email" || field.fieldType === "phone",
      ));

  if (normalizedFields.length === 0 && selectableCandidates.length > 0) {
    const fallbackFields = buildFallbackFieldsFromCandidates(
      selectableCandidates,
      defaultSignerRole,
    );
    if (fallbackFields.length > 0) {
      normalizedFields = normalizeFieldsForOverlay(
        fallbackFields,
        pageDimensions,
        pageCount,
      );
    }
  }

  // Ask for boxes directly when structural detection misses likely fields.
  if (normalizedFields.length === 0 || underDetected) {
    try {
      diagnostics.visionFallbackTriggered = true;

      const fallback = await locateFields(input);
      const minVisionConfidence = strictHallucinationGuard
        ? isLiteModel
          ? 0.55
          : 0.5
        : 0.3;
      diagnostics.visionFieldsRaw = fallback.fields.length;
      const confidenceFilteredVisionFields = fallback.fields.filter((field) => {
        const confidence = safeNumber(field.confidence, 1);
        return confidence >= minVisionConfidence;
      });
      diagnostics.visionFieldsAfterConfidence =
        confidenceFilteredVisionFields.length;

      const mappedVisionFields = mapVisionFallbackFields(
        confidenceFilteredVisionFields,
        pageDimensions,
        pageCount,
      );

      const stabilizedVision = stabilizeVisionFallbackFields(
        mappedVisionFields,
        selectableCandidates,
        pageDimensions,
        {
          strict: strictHallucinationGuard,
          minAnchorScore: isLiteModel ? 0.95 : 1.1,
        },
      );

      diagnostics.visionFieldsAnchored = stabilizedVision.stats.anchoredCount;
      diagnostics.visionFieldsRejected = stabilizedVision.stats.rejectedCount;
      diagnostics.visionFieldsRejectedLowSignal =
        stabilizedVision.stats.rejectedLowSignalCount;
      diagnostics.visionFieldsRejectedOversize =
        stabilizedVision.stats.rejectedOversizeCount;
      diagnostics.visionFieldsKeptUnanchored =
        stabilizedVision.stats.keptUnanchoredCount;

      const visionFields = stabilizedVision.fields;
      if (visionFields.length > 0) {
        normalizedFields = normalizeFieldsForOverlay(
          mergeFieldsPreferWidgets(normalizedFields, visionFields),
          pageDimensions,
          pageCount,
        );
      }

      if (fallback.signerRoles && fallback.signerRoles.length > 0) {
        normalizedSignerRoles = normalizeSignerRoles([
          ...normalizedSignerRoles,
          ...fallback.signerRoles,
        ]);
      }
    } catch (fallbackError) {
      if (process.env.NODE_ENV !== "test") {
        safeConsole.warn("Waiver analysis vision fallback failed", {
          errorClass:
            fallbackError instanceof Error
              ? fallbackError.name
              : "unknown_error",
        });
      }
    }
  }

  const completed = detection.completeDetection({
    fields: normalizedFields,
    roles: normalizedSignerRoles,
    textItems,
    candidates,
    labels,
    checkboxes,
    defaultRole: defaultSignerRole,
  });
  normalizedSignerRoles = completed.roles;
  normalizedFields = normalizeFieldsForOverlay(
    completed.fields,
    pageDimensions,
    pageCount,
  );

  normalizedFields = ensurePageCoverageForLabels({
    labels: fieldCoverageLabels,
    selectableCandidates,
    existingFields: normalizedFields,
    pageDimensions,
    pageCount,
    defaultSignerRole,
    roles: normalizedSignerRoles,
  });

  normalizedFields = pruneFieldsByLabelCoverage({
    fields: normalizedFields,
    labels: fieldCoverageLabels,
    selectableCandidates,
    pageCount,
  });

  diagnostics.finalFieldCount = normalizedFields.length;

  const shouldIncludeDiagnostics =
    includeDiagnostics && process.env.NODE_ENV !== "production";

  return {
    pageCount,
    pageDimensions,
    signerRoles: normalizedSignerRoles,
    fields: normalizedFields,
    summary: structured.summary,
    recommendations: structured.recommendations,
    ...(shouldIncludeDiagnostics ? { diagnostics } : {}),
  };
}
