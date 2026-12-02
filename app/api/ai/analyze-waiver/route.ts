import { safeConsole } from "@/lib/safe-console";
import { createHash } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";
import { generateText, Output } from "ai";
import { z } from "zod";
import { isAuthSessionMissingError } from "@supabase/supabase-js";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { PDFDocument } from "pdf-lib";
import { extractPdfTextWithPositions } from "@/lib/waiver/pdf-text-extract";
import { getCustomPlacementFieldSize } from "@/lib/waiver/custom-field-config";
import { findLabels } from "@/lib/waiver/label-detection";
import { detectCandidateAreas } from "@/lib/waiver/candidate-detection";
import { detectPdfWidgets } from "@/lib/waiver/pdf-field-detect";
import type { CandidateArea } from "@/lib/waiver/candidate-detection";
import type { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import * as detection from "@/lib/waiver/detection-backfill";
import { getRelevantSignerRole } from "@/lib/waiver/signer-role-match";
import { AI_MODEL_FAST, AI_MODEL_FALLBACK_CHAIN } from "@/lib/ai/models";
import { prepareTrackedAiCall } from "@/lib/ai/with-ai-tracking";
import {
  buildAnalyzeWaiverQuotaIdentity,
  consumeAnalyzeWaiverQuota,
} from "@/lib/ai/analyze-waiver-rate-limit";
import { getRequestIp } from "@/lib/ai/parse-project-rate-limit-config";

const FIELD_TYPES = [
  "signature",
  "name",
  "date",
  "email",
  "phone",
  "address",
  "text",
  "checkbox",
  "radio",
  "dropdown",
  "initial",
] as const;

const ENABLE_VISION_FALLBACK = true;
const DEFAULT_STRICT_HALLUCINATION_GUARD = true;
const DEFAULT_AI_MODEL = AI_MODEL_FAST;
const ALLOWED_AI_MODELS = new Set<string>(AI_MODEL_FALLBACK_CHAIN);

// Phase 3: New schema for AI output with candidate selection
const SelectedFieldSchema = z.object({
  candidateId: z
    .string()
    .describe(
      "ID of the selected candidate area from the structured input data",
    ),
  fieldType: z.enum(FIELD_TYPES).describe("Type of form field"),
  signerRole: z
    .string()
    .describe(
      'Who should fill this field (e.g., "volunteer", "parent", "guardian")',
    ),
  label: z.string().describe("Human-readable label for this field"),
  required: z.boolean().describe("Whether this field is required"),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Confidence score for this classification (0-1)"),
  reasoning: z
    .string()
    .optional()
    .describe("Brief explanation of why this candidate was selected"),
});

const WaiverClassificationSchema = z.object({
  pageCount: z.number().finite().describe("Total number of pages in the PDF"),
  selectedFields: z
    .array(SelectedFieldSchema)
    .describe(
      "Fields identified by selecting candidate IDs from the structured input",
    ),
  signerRoles: z.array(
    z.object({
      roleKey: z
        .string()
        .describe(
          'Machine-readable key (e.g., "volunteer", "parent", "guardian")',
        ),
      label: z
        .string()
        .describe(
          'Human-readable label (e.g., "Volunteer", "Parent/Guardian")',
        ),
      required: z
        .boolean()
        .describe("Whether this role must sign based on the waiver text"),
      description: z
        .string()
        .optional()
        .describe("Context about when this signer is needed"),
    }),
  ),
  summary: z.string().describe("Brief summary of what the waiver covers"),
  recommendations: z
    .array(z.string())
    .describe("Suggestions for setting up the waiver fields"),
  reasoning: z
    .string()
    .optional()
    .describe(
      "Overall reasoning about the document structure and field selections",
    ),
});

const VisionDetectedFieldSchema = z.object({
  fieldType: z.enum(FIELD_TYPES).describe("Type of form field"),
  label: z.string().describe("Human-readable label for this field"),
  signerRole: z
    .string()
    .describe("Who should fill this field (e.g., volunteer, parent, guardian)"),
  pageIndex: z
    .number()
    .int()
    .nonnegative()
    .describe("Page index (prefer 0-based; 1-based accepted and normalized)"),
  normalizedBoxTopLeft: z
    .object({
      x: z.number().min(0),
      y: z.number().min(0),
      width: z.number().min(0),
      height: z.number().min(0),
    })
    .describe(
      "Box using TOP-LEFT origin. Values may be normalized (0..1) OR absolute page units.",
    ),
  required: z.boolean(),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .optional()
    .describe("Confidence score for this placement (0-1)"),
  reasoning: z.string().optional(),
});

const VisionFallbackSchema = z.object({
  fields: z.array(VisionDetectedFieldSchema),
  signerRoles: z
    .array(
      z.object({
        roleKey: z.string(),
        label: z.string(),
        required: z.boolean(),
        description: z.string().optional(),
      }),
    )
    .optional(),
  summary: z.string().optional(),
  recommendations: z.array(z.string()).optional(),
});

interface PageDimension {
  pageIndex: number;
  width: number;
  height: number;
}

/**
 * Phase 4 Standardization: All coordinates in this system use PDF coordinate space:
 * - Origin: bottom-left corner of each page
 * - Units: PDF points (1/72 inch)
 * - Y-axis: increases upward from page bottom
 *
 * No coordinate system inference or y-axis flipping is performed.
 */
interface ParsedField {
  fieldType: (typeof FIELD_TYPES)[number];
  label: string;
  signerRole: string;
  pageIndex: number;
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  required: boolean;
  notes?: string;
}
type ParsedRole = z.infer<
  typeof WaiverClassificationSchema
>["signerRoles"][number];
export type AnalyzeWaiverNormalizedField = ParsedField;
export type AnalyzeWaiverPageDimension = PageDimension;

export interface SelectableCandidate {
  id: string;
  pageIndex: number;
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  typeHint: string;
  score: number;
  source: "widget" | "underscore" | "right_of_label" | "checkbox";
  nearbyLabelTypes?: string[];
  required?: boolean;
  label?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function safeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function appendFieldNote(
  existing: string | undefined,
  addition: string,
): string {
  const trimmedExisting = existing?.trim();
  if (!trimmedExisting) return addition;
  if (trimmedExisting.includes(addition)) return trimmedExisting;
  return `${trimmedExisting} | ${addition}`;
}

function normalizeRoleKey(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return cleaned || "volunteer";
}

function getIou(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);

  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;

  if (interArea === 0) return 0;

  const areaA = Math.max(0, a.width) * Math.max(0, a.height);
  const areaB = Math.max(0, b.width) * Math.max(0, b.height);
  const unionArea = areaA + areaB - interArea;

  return unionArea > 0 ? interArea / unionArea : 0;
}

function toFieldTypeHint(raw: string): (typeof FIELD_TYPES)[number] {
  const normalized = raw.toLowerCase();

  if (normalized === "printed_name") return "name";
  if (normalized === "initials") return "initial";
  if (
    normalized === "parent_guardian" ||
    normalized === "witness" ||
    normalized === "other"
  )
    return "text";

  if ((FIELD_TYPES as readonly string[]).includes(normalized)) {
    return normalized as (typeof FIELD_TYPES)[number];
  }

  return "text";
}

function inferWidgetFieldType(
  widget: DetectedPdfField,
): (typeof FIELD_TYPES)[number] {
  const base = toFieldTypeHint(widget.fieldType);
  if (base !== "text") {
    return base;
  }

  const name = (widget.fieldName || "").toLowerCase();

  if (/signature|sign_here|signer_sign|parent_sign|guardian_sign/.test(name))
    return "signature";
  if (/initial/.test(name)) return "initial";
  if (/date|signed_on|dob/.test(name)) return "date";
  if (/name|print_name|printed_name/.test(name)) return "name";
  if (/email|e_mail/.test(name)) return "email";
  if (/phone|mobile|cell/.test(name)) return "phone";

  return "text";
}

function toDefaultFieldLabel(fieldName: string, typeHint: string): string {
  const cleaned = fieldName.replace(/[_-]+/g, " ").trim();

  if (cleaned.length > 0) {
    return cleaned
      .split(" ")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  return `Field (${typeHint})`;
}

function defaultLabelForType(fieldType: (typeof FIELD_TYPES)[number]) {
  switch (fieldType) {
    case "signature":
      return "Signature";
    case "initial":
      return "Initials";
    case "date":
      return "Date";
    case "name":
      return "Name";
    case "email":
      return "Email";
    case "phone":
      return "Phone";
    case "address":
      return "Address";
    default:
      return "Text";
  }
}

function shouldIncludeFallbackCandidate(candidate: SelectableCandidate) {
  if (candidate.source === "widget") return false;

  const allowedTypes = new Set<(typeof FIELD_TYPES)[number]>([
    "signature",
    "initial",
    "date",
    "name",
    "email",
    "phone",
    "address",
  ]);

  if (allowedTypes.has(candidate.typeHint as (typeof FIELD_TYPES)[number])) {
    return candidate.score >= 0.25;
  }

  if (candidate.nearbyLabelTypes?.length) {
    return candidate.score >= 0.35;
  }

  return false;
}

function buildFallbackFieldsFromCandidates(
  candidates: SelectableCandidate[],
  signerRoleKey: string,
): ParsedField[] {
  const filtered = candidates
    .filter(shouldIncludeFallbackCandidate)
    .slice(0, 40);

  return filtered.map((candidate) => {
    const fieldType = toFieldTypeHint(candidate.typeHint);

    return {
      fieldType,
      label: candidate.label || defaultLabelForType(fieldType),
      signerRole: signerRoleKey,
      pageIndex: candidate.pageIndex,
      boundingBox: {
        x: candidate.rect.x,
        y: candidate.rect.y,
        width: candidate.rect.width,
        height: candidate.rect.height,
      },
      required: candidate.required ?? fieldType === "signature",
      notes: "Fallback from candidate detection (underscores/boxes)",
    };
  });
}

const LABEL_TYPE_TO_FIELD_TYPE: Record<string, (typeof FIELD_TYPES)[number]> = {
  signature: "signature",
  date: "date",
  printed_name: "name",
  name: "name",
  initials: "initial",
  email: "email",
  phone: "phone",
  address: "address",
  parent_guardian: "signature",
  witness: "signature",
  checkbox: "checkbox",
};

const MAX_FIELDS_PER_PAGE_TYPE = 3;

const FIELD_TYPE_TO_LABEL_TYPES: Record<
  (typeof FIELD_TYPES)[number],
  string[]
> = {
  signature: ["signature", "parent_guardian", "witness"],
  date: ["date"],
  name: ["printed_name", "name"],
  initial: ["initials"],
  email: ["email"],
  phone: ["phone"],
  address: ["address"],
  text: [],
  checkbox: ["checkbox"],
  radio: [],
  dropdown: [],
};

interface VisionStabilizationStats {
  inputCount: number;
  anchoredCount: number;
  rejectedCount: number;
  keptUnanchoredCount: number;
  rejectedLowSignalCount: number;
  rejectedOversizeCount: number;
}

function getNormalizedCenterDistance(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  page: PageDimension,
): number {
  const aCenterX = a.x + a.width / 2;
  const aCenterY = a.y + a.height / 2;
  const bCenterX = b.x + b.width / 2;
  const bCenterY = b.y + b.height / 2;

  const distance = Math.hypot(aCenterX - bCenterX, aCenterY - bCenterY);
  const diagonal = Math.max(Math.hypot(page.width, page.height), 1);
  return distance / diagonal;
}

function getMaxVisionWidthRatio(
  fieldType: (typeof FIELD_TYPES)[number],
): number {
  switch (fieldType) {
    case "signature":
      return 0.82;
    case "name":
    case "email":
    case "address":
      return 0.72;
    case "phone":
      return 0.55;
    case "date":
      return 0.42;
    case "initial":
    case "checkbox":
      return 0.25;
    default:
      return 0.8;
  }
}

function getMaxVisionAreaRatio(
  fieldType: (typeof FIELD_TYPES)[number],
): number {
  switch (fieldType) {
    case "signature":
      return 0.16;
    case "name":
    case "email":
    case "address":
      return 0.12;
    case "phone":
      return 0.08;
    case "date":
      return 0.06;
    case "initial":
      return 0.03;
    case "checkbox":
      return 0.02;
    default:
      return 0.2;
  }
}

function stabilizeVisionFallbackFields(
  fields: ParsedField[],
  selectableCandidates: SelectableCandidate[],
  pageDimensions: PageDimension[],
  options?: {
    strict?: boolean;
    minAnchorScore?: number;
  },
): {
  fields: ParsedField[];
  stats: VisionStabilizationStats;
} {
  const strict = options?.strict ?? DEFAULT_STRICT_HALLUCINATION_GUARD;
  const minAnchorScore = options?.minAnchorScore ?? 1.1;

  const stats: VisionStabilizationStats = {
    inputCount: fields.length,
    anchoredCount: 0,
    rejectedCount: 0,
    keptUnanchoredCount: 0,
    rejectedLowSignalCount: 0,
    rejectedOversizeCount: 0,
  };

  if (fields.length === 0) {
    return { fields: [], stats };
  }

  const candidatesByPage = new Map<number, SelectableCandidate[]>();
  for (const candidate of selectableCandidates) {
    const list = candidatesByPage.get(candidate.pageIndex) ?? [];
    list.push(candidate);
    candidatesByPage.set(candidate.pageIndex, list);
  }

  const stabilized: ParsedField[] = [];

  for (const field of fields) {
    const page = pageDimensions[field.pageIndex] ?? pageDimensions[0];
    if (!page) continue;

    const candidatesForPage = candidatesByPage.get(field.pageIndex) ?? [];
    const labelTypes = FIELD_TYPE_TO_LABEL_TYPES[field.fieldType] ?? [];

    let bestCandidate: SelectableCandidate | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    let bestIou = 0;
    let bestTypeMatch = false;
    let bestLabelMatch = false;

    for (const candidate of candidatesForPage) {
      const iou = getIou(field.boundingBox, candidate.rect);
      const normalizedDistance = getNormalizedCenterDistance(
        field.boundingBox,
        candidate.rect,
        page,
      );
      const typeMatch = candidate.typeHint === field.fieldType;
      const labelMatch =
        candidate.nearbyLabelTypes?.some((t) => labelTypes.includes(t)) ??
        false;
      const sourceBoost =
        candidate.source === "widget"
          ? 0.45
          : candidate.source === "underscore"
            ? 0.2
            : 0.12;

      const score =
        iou * 1.55 +
        (typeMatch ? 0.75 : 0) +
        (labelMatch ? 0.45 : 0) +
        candidate.score * 0.5 +
        sourceBoost -
        normalizedDistance * 0.35;

      if (score > bestScore) {
        bestCandidate = candidate;
        bestScore = score;
        bestIou = iou;
        bestTypeMatch = typeMatch;
        bestLabelMatch = labelMatch;
      }
    }

    if (
      bestCandidate &&
      (bestScore >= minAnchorScore ||
        (bestIou >= 0.22 &&
          (bestTypeMatch ||
            bestLabelMatch ||
            bestCandidate.source === "widget")))
    ) {
      stabilized.push({
        ...field,
        boundingBox: {
          x: bestCandidate.rect.x,
          y: bestCandidate.rect.y,
          width: bestCandidate.rect.width,
          height: bestCandidate.rect.height,
        },
        notes: appendFieldNote(
          field.notes,
          `Snapped to structural candidate ${bestCandidate.id}`,
        ),
      });
      stats.anchoredCount += 1;
      continue;
    }

    const widthRatio =
      page.width > 0 ? field.boundingBox.width / page.width : 1;
    const areaRatio =
      page.width > 0 && page.height > 0
        ? (field.boundingBox.width * field.boundingBox.height) /
          (page.width * page.height)
        : 1;

    const maxWidthRatio = getMaxVisionWidthRatio(field.fieldType);
    const maxAreaRatio = getMaxVisionAreaRatio(field.fieldType);
    const oversize = widthRatio > maxWidthRatio || areaRatio > maxAreaRatio;

    const hasLocalSignal = candidatesForPage.some((candidate) => {
      const normalizedDistance = getNormalizedCenterDistance(
        field.boundingBox,
        candidate.rect,
        page,
      );
      if (normalizedDistance > 0.2) return false;

      const typeMatch = candidate.typeHint === field.fieldType;
      const labelMatch =
        candidate.nearbyLabelTypes?.some((t) => labelTypes.includes(t)) ??
        false;
      return typeMatch || labelMatch || candidate.score >= 0.7;
    });

    if (strict && (oversize || !hasLocalSignal)) {
      stats.rejectedCount += 1;
      if (oversize) stats.rejectedOversizeCount += 1;
      if (!hasLocalSignal) stats.rejectedLowSignalCount += 1;
      continue;
    }

    stabilized.push({
      ...field,
      notes: appendFieldNote(
        field.notes,
        "Unanchored vision fallback placement (review recommended)",
      ),
    });
    stats.keptUnanchoredCount += 1;
  }

  return {
    fields: stabilized,
    stats,
  };
}

function buildLabelCountsByPageType(
  labels: { type: string; pageIndex: number }[],
  pageCount: number,
) {
  const labelCounts = new Map<string, number>();

  for (const label of labels) {
    const fieldType = LABEL_TYPE_TO_FIELD_TYPE[label.type];
    if (!fieldType) continue;

    const pageIndex = normalizePageIndex(label.pageIndex, pageCount, false);
    const key = `${pageIndex}:${fieldType}`;
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }

  return labelCounts;
}

function pruneFieldsByLabelCoverage({
  fields,
  labels,
  selectableCandidates,
  pageCount,
}: {
  fields: ParsedField[];
  labels: { type: string; pageIndex: number }[];
  selectableCandidates: SelectableCandidate[];
  pageCount: number;
}): ParsedField[] {
  if (fields.length === 0) return fields;

  const labelCounts = buildLabelCountsByPageType(labels, pageCount);
  const candidatesByPage = new Map<number, SelectableCandidate[]>();

  for (const candidate of selectableCandidates) {
    const list = candidatesByPage.get(candidate.pageIndex) ?? [];
    list.push(candidate);
    candidatesByPage.set(candidate.pageIndex, list);
  }

  const grouped = new Map<string, ParsedField[]>();

  for (const field of fields) {
    const key = `${field.pageIndex}:${field.fieldType}`;
    const list = grouped.get(key) ?? [];
    list.push(field);
    grouped.set(key, list);
  }

  const pruned: ParsedField[] = [];

  for (const [key, groupFields] of grouped.entries()) {
    const [pageIndexRaw, fieldTypeRaw] = key.split(":");
    const pageIndex = Number(pageIndexRaw);
    const fieldType = fieldTypeRaw as (typeof FIELD_TYPES)[number];
    if (!Number.isFinite(pageIndex)) continue;

    const labelCount = labelCounts.get(key) ?? 0;
    const widgetFields = groupFields.filter((field) =>
      field.notes?.includes("embedded PDF form widget"),
    );

    let allowedCount =
      labelCount > 0 ? Math.min(labelCount, MAX_FIELDS_PER_PAGE_TYPE) : 0;
    if (widgetFields.length > allowedCount) {
      allowedCount = widgetFields.length;
    }

    if (allowedCount === 0) {
      if (widgetFields.length > 0) {
        pruned.push(...widgetFields);
      }
      continue;
    }

    const candidatesForPage = candidatesByPage.get(pageIndex) ?? [];
    const labelTypes = FIELD_TYPE_TO_LABEL_TYPES[fieldType] ?? [];

    const scored = groupFields.map((field) => {
      if (field.notes?.includes("embedded PDF form widget")) {
        return { field, score: 1000 };
      }

      let bestScore = 0;
      let bestIou = 0;

      for (const candidate of candidatesForPage) {
        const iou = getIou(field.boundingBox, candidate.rect);
        if (iou <= 0.1) continue;

        const typeMatch = candidate.typeHint === fieldType ? 0.6 : 0;
        const labelMatch = candidate.nearbyLabelTypes?.some((t) =>
          labelTypes.includes(t),
        )
          ? 0.3
          : 0;
        const score = candidate.score + iou + typeMatch + labelMatch;

        if (score > bestScore) {
          bestScore = score;
          bestIou = iou;
        }
      }

      return { field, score: bestScore + bestIou };
    });

    scored.sort((a, b) => b.score - a.score);
    pruned.push(...scored.slice(0, allowedCount).map((entry) => entry.field));
  }

  return pruned;
}

function ensurePageCoverageForLabels({
  labels,
  selectableCandidates,
  existingFields,
  pageDimensions,
  pageCount,
  defaultSignerRole,
  roles,
}: {
  labels: { type: string; pageIndex: number }[];
  selectableCandidates: SelectableCandidate[];
  existingFields: ParsedField[];
  pageDimensions: PageDimension[];
  pageCount: number;
  defaultSignerRole: string;
  roles: ParsedRole[];
}): ParsedField[] {
  if (pageCount <= 1) return existingFields;

  const labelCounts = new Map<string, number>();

  for (const label of labels) {
    const fieldType = LABEL_TYPE_TO_FIELD_TYPE[label.type];
    if (!fieldType) continue;

    const pageIndex = normalizePageIndex(label.pageIndex, pageCount, false);
    const key = `${pageIndex}:${label.type}`;
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }

  const additions: ParsedField[] = [];
  const usedCandidateIds = new Set<string>();

  const getExistingCount = (
    pageIndex: number,
    fieldType: (typeof FIELD_TYPES)[number],
  ) =>
    existingFields.filter(
      (field) => field.pageIndex === pageIndex && field.fieldType === fieldType,
    ).length +
    additions.filter(
      (field) => field.pageIndex === pageIndex && field.fieldType === fieldType,
    ).length;

  const overlapsExisting = (
    pageIndex: number,
    candidate: SelectableCandidate,
  ) =>
    [...existingFields, ...additions].some((field) => {
      if (field.pageIndex !== pageIndex) return false;
      return getIou(field.boundingBox, candidate.rect) > 0.35;
    });

  for (const [key, count] of labelCounts.entries()) {
    const [pageIndexRaw, labelType] = key.split(":");
    const pageIndex = Number(pageIndexRaw);
    const fieldType = LABEL_TYPE_TO_FIELD_TYPE[labelType];
    if (!fieldType || !Number.isFinite(pageIndex)) continue;

    const targetCount = Math.min(Math.max(count, 1), MAX_FIELDS_PER_PAGE_TYPE);
    let needed = targetCount - getExistingCount(pageIndex, fieldType);
    if (needed <= 0) continue;

    const signerRole = getRelevantSignerRole(
      labelType,
      roles,
      defaultSignerRole,
    );

    const candidatesForPage = selectableCandidates
      .filter((candidate) => candidate.pageIndex === pageIndex)
      .map((candidate) => {
        const typeMatch = candidate.typeHint === fieldType ? 1 : 0;
        const labelMatch = candidate.nearbyLabelTypes?.includes(labelType)
          ? 1
          : 0;
        const scoreBoost = typeMatch * 0.6 + labelMatch * 0.35;
        return {
          candidate,
          score: candidate.score + scoreBoost,
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score || a.candidate.id.localeCompare(b.candidate.id),
      );

    for (const { candidate } of candidatesForPage) {
      if (needed <= 0) break;
      if (usedCandidateIds.has(candidate.id)) continue;

      const typeMatch = candidate.typeHint === fieldType;
      const labelMatch =
        candidate.nearbyLabelTypes?.includes(labelType) ?? false;

      if (!typeMatch && !labelMatch) continue;
      if (overlapsExisting(pageIndex, candidate)) continue;

      additions.push({
        fieldType,
        label: candidate.label || defaultLabelForType(fieldType),
        signerRole,
        pageIndex: candidate.pageIndex,
        boundingBox: {
          x: candidate.rect.x,
          y: candidate.rect.y,
          width: candidate.rect.width,
          height: candidate.rect.height,
        },
        required: candidate.required ?? fieldType === "signature",
        notes: `Auto-added for ${signerRole} to ensure per-page coverage from labels`,
      });

      usedCandidateIds.add(candidate.id);
      needed -= 1;
    }
  }

  if (additions.length === 0) return existingFields;

  return normalizeFieldsForOverlay(
    [...existingFields, ...additions],
    pageDimensions,
    pageCount,
  );
}

function buildSelectableCandidates(
  candidates: CandidateArea[],
  widgets: DetectedPdfField[],
): SelectableCandidate[] {
  const widgetCandidates: SelectableCandidate[] = widgets
    .filter((w) => w.fieldType !== "unknown" && w.fieldType !== "button")
    .map((w, index) => ({
      id: `widget:${w.pageIndex}:${index}:${w.fieldName || "field"}`,
      pageIndex: w.pageIndex,
      rect: {
        x: w.rect.x,
        y: w.rect.y,
        width: w.rect.width,
        height: w.rect.height,
      },
      typeHint: inferWidgetFieldType(w),
      score: 1,
      source: "widget",
      nearbyLabelTypes: [],
      required: w.required,
      label: toDefaultFieldLabel(w.fieldName, w.fieldType),
    }));

  const lineCandidates: SelectableCandidate[] = candidates.map((c) => ({
    id: c.id,
    pageIndex: c.pageIndex,
    rect: c.rect,
    typeHint: toFieldTypeHint(c.typeHint),
    score: c.score,
    source: c.source,
    nearbyLabelTypes: c.nearbyLabelTypes,
  }));

  return [...widgetCandidates, ...lineCandidates].sort((a, b) => {
    const byScore = b.score - a.score;
    if (byScore !== 0) return byScore;

    // Phase 5: deterministically prioritize widgets on score ties.
    if (a.source === "widget" && b.source !== "widget") return -1;
    if (b.source === "widget" && a.source !== "widget") return 1;

    return a.id.localeCompare(b.id);
  });
}

function mapSelectionsToFields(
  selections: z.infer<typeof SelectedFieldSchema>[],
  selectableCandidates: SelectableCandidate[],
): ParsedField[] {
  const shouldLogWarnings = process.env.NODE_ENV !== "test";
  const candidateById = new Map(selectableCandidates.map((c) => [c.id, c]));

  const mapped = selections.map((selection) => {
    const selected = candidateById.get(selection.candidateId);
    if (!selected) {
      if (shouldLogWarnings) {
        safeConsole.warn(
          "Application diagnostic from app/api/ai/analyze-waiver/route",
          `Candidate ID not found: ${selection.candidateId}`,
        );
      }
      return null;
    }

    // Phase 6: Validate candidate has finite coordinates (reject NaN/Infinity)
    // Note: Negative coordinates are allowed here - normalization will fix them
    const hasValidCoordinates =
      Number.isFinite(selected.rect.x) &&
      Number.isFinite(selected.rect.y) &&
      Number.isFinite(selected.rect.width) &&
      Number.isFinite(selected.rect.height);

    if (!hasValidCoordinates) {
      if (shouldLogWarnings) {
        safeConsole.warn(
          "Application diagnostic from app/api/ai/analyze-waiver/route",
          `Candidate has invalid coordinates: ${selection.candidateId}`,
          selected.rect,
        );
      }
      return null;
    }

    const field: ParsedField = {
      fieldType: selection.fieldType,
      label: selection.label,
      signerRole: normalizeRoleKey(selection.signerRole),
      pageIndex: selected.pageIndex,
      boundingBox: {
        x: selected.rect.x,
        y: selected.rect.y,
        width: selected.rect.width,
        height: selected.rect.height,
      },
      required: selection.required,
    };

    if (selection.reasoning) {
      field.notes = selection.reasoning;
    }

    return field;
  });

  return mapped.filter((f): f is ParsedField => f !== null);
}

function mapWidgetsToFields(widgets: DetectedPdfField[]): ParsedField[] {
  return widgets
    .filter((w) => w.fieldType !== "unknown" && w.fieldType !== "button")
    .map((w) => ({
      fieldType: inferWidgetFieldType(w),
      label: toDefaultFieldLabel(w.fieldName, w.fieldType),
      signerRole: "volunteer",
      pageIndex: w.pageIndex,
      boundingBox: {
        x: w.rect.x,
        y: w.rect.y,
        width: w.rect.width,
        height: w.rect.height,
      },
      required: Boolean(w.required),
      notes: "Detected from embedded PDF form widget",
    }));
}

function mapVisionFallbackFields(
  fields: z.infer<typeof VisionDetectedFieldSchema>[],
  pageDimensions: PageDimension[],
  pageCount: number,
): ParsedField[] {
  const rawIndexes = fields.map((field) =>
    Math.round(safeNumber(field.pageIndex, 0)),
  );
  const convertFromOneBased = shouldConvertFromOneBased(rawIndexes, pageCount);

  const mapped: ParsedField[] = fields.map((field) => {
    const rawIndex = Math.round(safeNumber(field.pageIndex, 0));
    const clampedIndex = normalizePageIndex(
      rawIndex,
      pageCount,
      convertFromOneBased,
    );
    const page = pageDimensions[clampedIndex] ?? pageDimensions[0];

    const nx = safeNumber(field.normalizedBoxTopLeft.x, 0);
    const nyTop = safeNumber(field.normalizedBoxTopLeft.y, 0);
    const nwidth = safeNumber(field.normalizedBoxTopLeft.width, 0);
    const nheight = safeNumber(field.normalizedBoxTopLeft.height, 0);

    const width = nwidth <= 1 ? nwidth * page.width : nwidth;
    const height = nheight <= 1 ? nheight * page.height : nheight;
    const x = nx <= 1 ? nx * page.width : nx;
    const yTop = nyTop <= 1 ? nyTop * page.height : nyTop;
    const y = page.height - yTop - height;

    return {
      fieldType: field.fieldType,
      label: field.label,
      signerRole: field.signerRole,
      pageIndex: clampedIndex,
      boundingBox: { x, y, width, height },
      required: field.required,
      notes: appendFieldNote(field.reasoning, "Vision fallback placement"),
    };
  });

  return normalizeFieldsForOverlay(mapped, pageDimensions, pageCount, {
    convertFromOneBased: false,
  });
}

function mergeFieldsPreferWidgets(
  widgetFields: ParsedField[],
  aiFields: ParsedField[],
): ParsedField[] {
  const merged: ParsedField[] = [...widgetFields];

  for (const aiField of aiFields) {
    const overlappingWidgetIndex = merged.findIndex((widgetField) => {
      if (widgetField.pageIndex !== aiField.pageIndex) return false;
      const iou = getIou(widgetField.boundingBox, aiField.boundingBox);
      if (iou < 0.5) return false;

      // Widget extraction often returns generic "text" fields for semantically specific inputs.
      const typeCompatible =
        widgetField.fieldType === aiField.fieldType ||
        widgetField.fieldType === "text" ||
        aiField.fieldType === "text";

      return typeCompatible;
    });

    if (overlappingWidgetIndex >= 0) {
      // Keep widget geometry (authoritative), but preserve AI semantic metadata.
      const widgetField = merged[overlappingWidgetIndex];
      merged[overlappingWidgetIndex] = {
        ...widgetField,
        label: aiField.label || widgetField.label,
        signerRole: aiField.signerRole || widgetField.signerRole,
        required: aiField.required || widgetField.required,
        notes: aiField.notes ?? widgetField.notes,
      };
      continue;
    }

    merged.push(aiField);
  }

  return merged;
}

function toRoleLabel(roleKey: string): string {
  return roleKey
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function shouldConvertFromOneBased(
  pageIndexes: number[],
  pageCount: number,
): boolean {
  if (pageIndexes.length === 0) return false;

  const hasZero = pageIndexes.some((idx) => idx === 0);
  if (hasZero) return false;

  const min = Math.min(...pageIndexes);
  const max = Math.max(...pageIndexes);

  return min >= 1 && max <= pageCount;
}

function normalizePageIndex(
  rawPageIndex: number,
  pageCount: number,
  convertFromOneBased: boolean,
): number {
  const numeric = Math.round(safeNumber(rawPageIndex, 0));
  const base = convertFromOneBased ? numeric - 1 : numeric;
  return clamp(base, 0, Math.max(pageCount - 1, 0));
}

/**
 * Phase 4: Normalizes field coordinates for overlay rendering.
 *
 * CONTRACT:
 * - Input coordinates MUST be in PDF coordinate space (bottom-left origin, points)
 * - Output coordinates are in the same space (no y-axis flipping)
 * - Only performs: negative dimension fixes, page index normalization, bounds clamping, minimum size enforcement
 *
 * No coordinate system inference or conversion is performed.
 */
function normalizeFieldsForOverlay(
  fields: ParsedField[],
  pageDimensions: PageDimension[],
  pageCount: number,
  options?: {
    convertFromOneBased?: boolean;
  },
): ParsedField[] {
  const pageIndexes = fields.map((f) => Math.round(safeNumber(f.pageIndex, 0)));
  const convertFromOneBased =
    options?.convertFromOneBased ??
    shouldConvertFromOneBased(pageIndexes, pageCount);

  const normalized: ParsedField[] = [];

  for (const field of fields) {
    const pageIndex = normalizePageIndex(
      field.pageIndex,
      pageCount,
      convertFromOneBased,
    );
    const page = pageDimensions[pageIndex] ?? pageDimensions[0];
    if (!page) continue;

    let x = safeNumber(field.boundingBox.x, 0);
    let y = safeNumber(field.boundingBox.y, 0);
    let width = safeNumber(field.boundingBox.width, 0);
    let height = safeNumber(field.boundingBox.height, 0);

    if (width < 0) {
      x += width;
      width = Math.abs(width);
    }
    if (height < 0) {
      y += height;
      height = Math.abs(height);
    }

    // Phase 4: No y-axis flipping - coordinates are already in bottom-left PDF space

    const minWidth =
      field.fieldType === "signature"
        ? 72
        : field.fieldType === "checkbox"
          ? 10
          : 24;
    const minHeight =
      field.fieldType === "signature"
        ? getCustomPlacementFieldSize("signature").minHeight
        : field.fieldType === "checkbox"
          ? 10
          : 12;

    width = Math.max(width, minWidth);
    height = Math.max(height, minHeight);

    if (width > page.width) width = page.width;
    if (height > page.height) height = page.height;

    x = clamp(x, 0, Math.max(page.width - width, 0));
    y = clamp(y, 0, Math.max(page.height - height, 0));

    const roleKey = normalizeRoleKey(field.signerRole);

    normalized.push({
      ...field,
      pageIndex,
      signerRole: roleKey,
      label: field.label.trim() || `${toRoleLabel(roleKey)} ${field.fieldType}`,
      required: Boolean(field.required),
      boundingBox: { x, y, width, height },
    });
  }

  return normalized;
}

function normalizeSignerRoles(roles: ParsedRole[]): ParsedRole[] {
  const roleMap = new Map<string, ParsedRole>();

  for (const role of roles) {
    const roleKey = normalizeRoleKey(role.roleKey || role.label);
    const existing = roleMap.get(roleKey);

    const normalizedRole: ParsedRole = {
      roleKey,
      label: role.label.trim() || toRoleLabel(roleKey),
      required: Boolean(role.required),
      description: role.description?.trim() || undefined,
    };

    if (!existing) {
      roleMap.set(roleKey, normalizedRole);
      continue;
    }

    roleMap.set(roleKey, {
      ...existing,
      required: existing.required || normalizedRole.required,
      label: existing.label || normalizedRole.label,
      description: existing.description || normalizedRole.description,
    });
  }

  if (roleMap.size === 0) {
    roleMap.set("volunteer", {
      roleKey: "volunteer",
      label: "Volunteer",
      required: true,
      description: undefined,
    });
  }

  return Array.from(roleMap.values());
}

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
    const selectedModel = ALLOWED_AI_MODELS.has(requestedModel)
      ? requestedModel
      : DEFAULT_AI_MODEL;
    const isLiteModel = selectedModel.includes("flash-lite");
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

    // Phase 3: Extract structural data from PDF
    const pdfData = new Uint8Array(arrayBuffer.slice(0));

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

    // Phase 5: Build unified selectable candidates (widgets first, then inferred line/box candidates)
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

    // Build structured input payload for AI with text content (capped)
    // Cap text items to prevent payload bloat (max 500 items, ~150 chars each)
    const MAX_TEXT_ITEMS = 500;
    const MAX_TEXT_LENGTH = 150;
    const cappedTextItems = textItems.slice(0, MAX_TEXT_ITEMS).map((item) => ({
      text:
        item.text.length > MAX_TEXT_LENGTH
          ? item.text.slice(0, MAX_TEXT_LENGTH) + "..."
          : item.text,
      pageIndex: item.pageIndex,
      rectInPoints: {
        x: Math.round(item.x),
        y: Math.round(item.y),
        width: Math.round(item.width),
        height: Math.round(item.height),
      },
    }));

    const structuredInput = JSON.stringify(
      {
        pages: pageDimensions.map((p) => ({
          pageIndex: p.pageIndex,
          width: p.width,
          height: p.height,
        })),
        textItems: cappedTextItems,
        textItemsTotal: textItems.length,
        labels: labels.map((l) => ({
          id: l.id,
          text: l.text,
          type: l.type,
          pageIndex: l.pageIndex,
          confidence: l.confidence,
          rectInPoints: {
            x: Math.round(l.rect.x),
            y: Math.round(l.rect.y),
            width: Math.round(l.rect.width),
            height: Math.round(l.rect.height),
          },
        })),
        candidates: selectableCandidates.map((c) => ({
          id: c.id,
          pageIndex: c.pageIndex,
          typeHint: c.typeHint,
          nearbyLabelTypes: c.nearbyLabelTypes ?? [],
          score: c.score,
          source: c.source,
          ...(c.source === "checkbox" && c.label ? { text: c.label } : {}),
          rectInPoints: {
            x: Math.round(c.rect.x),
            y: Math.round(c.rect.y),
            width: Math.round(c.rect.width),
            height: Math.round(c.rect.height),
          },
        })),
        widgets: widgets.map((w) => ({
          name: w.fieldName,
          type: w.fieldType,
          pageIndex: w.pageIndex,
          required: w.required,
        })),
      },
      null,
      2,
    );

    const trackedWaiverAnalysis = prepareTrackedAiCall({
      context: {
        scope: "platform",
        userId: posthogDistinctId,
        feature: "waiver-analysis",
      },
      modelId: selectedModel,
    });
    const waiverAnalysisStartedAt = Date.now();
    const result = await generateText({
      model: trackedWaiverAnalysis.model,
      experimental_telemetry: trackedWaiverAnalysis.telemetry,
      providerOptions: { gateway: trackedWaiverAnalysis.gatewayOptions },
      output: Output.object({ schema: WaiverClassificationSchema }),
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `You are analyzing a volunteer waiver/consent PDF to detect signature and form fields.

**YOUR TASK**: Look at the PDF visually and select the best candidate IDs for signature fields, dates, names, and other form fields.
Your output MUST maximize field coverage for all signer sections.

**COORDINATE SYSTEM**: All coordinates are in PDF points with BOTTOM-LEFT origin (y increases upward from page bottom).

**AVAILABLE CANDIDATES**:
${structuredInput}

**INSTRUCTIONS**:

1. **Look at the PDF visually** and identify where signatures, dates, names, initials, email, and phone fields should be filled in.
   - **IMPORTANT**: This PDF may have MULTIPLE PAGES. Check ALL pages for fields, not just page 0.
   - Each candidate has a pageIndex - make sure you select candidates from the correct page where you see the field.

2. **For each field you find**:
   - Look at the candidates array and find the candidateId that best matches the visual location AND page
   - The candidate should be near the label, on the SAME PAGE, and in a logical fill-in location
   - Prefer candidates with higher scores and matching typeHints
   - If the form has repeated sections (e.g., volunteer + parent/guardian), select candidates for EACH section, not just one
   - Pay attention to pageIndex in the candidate - a field on page 1 should use a candidate from pageIndex: 1

3. **Be direct and accurate**:
   - Select exactly where someone would naturally sign or fill in the field
   - Don't overthink - if you see "Signature:" followed by a line, select that candidate
   - If you see "Date:" with a line or underscores, select that candidate
   - Look for visual cues like lines, underscores, or blank spaces

4. **Classify fields correctly**:
   - signature: Where someone signs their name
   - date: Where a date goes  
   - name: Printed name fields
   - initial: Initial boxes
  - email: Email input fields
  - phone: Cell/phone input fields
   - checkbox: A consent box (candidate source "checkbox"), such as a photo release. Select every checkbox candidate whose text asks the signer to agree to something; use its text as the label and set required to false unless the waiver says it must be checked
   - Assign appropriate signerRole (volunteer, parent, guardian, witness)

5. **Signer-role coverage requirements**:
  - Identify ALL distinct signer roles present in the waiver text
  - If parent/guardian sections exist, include parent/guardian role(s)
  - If witness sections exist, include witness role
  - For each role, include at least one primary field (signature/name/date) when present
  - Do not collapse multiple signer sections into one generic role
  - Mark a parent/guardian role required: false when the waiver says it applies only to minors (for example "If the volunteer is under 18"). Keep it required when no such condition is written
  - Select the parent/guardian printed-name line as a name field for that role, not as a signature

6. **If no good candidates exist**:
   - Return empty selectedFields array
   - The system will use vision fallback to detect fields directly

**Key Point**: Trust what you see in the PDF. Select candidates that visually match where fields should be placed and return comprehensive coverage, not minimal coverage.`,
            },
            {
              type: "file",
              data: pdfBytes,
              mediaType: "application/pdf",
            },
          ],
        },
      ],
      temperature: 0,
    });
    await trackedWaiverAnalysis.logUsage({
      promptTokens: result.usage.inputTokens,
      completionTokens: result.usage.outputTokens,
      latencyMs: Date.now() - waiverAnalysisStartedAt,
    });
    const structured = result.output;

    // Phase 5: map AI selections from unified candidates, then merge with deterministic widget extraction.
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

    // Vision fallback: if no fields were produced from structural path, ask model to return boxes directly.
    if (
      ENABLE_VISION_FALLBACK &&
      (normalizedFields.length === 0 || underDetected)
    ) {
      try {
        diagnostics.visionFallbackTriggered = true;

        const visionSupportData = JSON.stringify(
          {
            labels: labels.slice(0, 120).map((label) => ({
              type: label.type,
              pageIndex: label.pageIndex,
              rectInPoints: {
                x: Math.round(label.rect.x),
                y: Math.round(label.rect.y),
                width: Math.round(label.rect.width),
                height: Math.round(label.rect.height),
              },
            })),
            candidates: selectableCandidates.slice(0, 180).map((candidate) => ({
              id: candidate.id,
              pageIndex: candidate.pageIndex,
              typeHint: candidate.typeHint,
              source: candidate.source,
              score: Number(candidate.score.toFixed(3)),
              nearbyLabelTypes: candidate.nearbyLabelTypes ?? [],
              rectInPoints: {
                x: Math.round(candidate.rect.x),
                y: Math.round(candidate.rect.y),
                width: Math.round(candidate.rect.width),
                height: Math.round(candidate.rect.height),
              },
            })),
          },
          null,
          2,
        );

        const trackedVisionFallback = prepareTrackedAiCall({
          context: {
            scope: "platform",
            userId: posthogDistinctId,
            feature: "waiver-analysis-vision-fallback",
          },
          modelId: selectedModel,
        });
        const visionFallbackStartedAt = Date.now();
        const fallback = await generateText({
          model: trackedVisionFallback.model,
          experimental_telemetry: trackedVisionFallback.telemetry,
          providerOptions: { gateway: trackedVisionFallback.gatewayOptions },
          output: Output.object({ schema: VisionFallbackSchema }),
          messages: [
            {
              role: "user",
              content: [
                {
                  type: "text",
                  text: `You are analyzing a waiver PDF to detect exactly where signature fields, dates, and other form fields should be placed.

**YOUR TASK**: Look at the PDF and return the bounding boxes for where each field should go.

**IMPORTANT - COORDINATE SYSTEM**:
- Return boxes in TOP-LEFT coordinates
- x: distance from left edge (0 = left, increases right)
- y: distance from TOP edge (0 = top, increases down)  
- width: box width
- height: box height
- Use normalized values between 0 and 1 (e.g., x: 0.1 means 10% from left edge)
- pageIndex: 0-based (0 = first page, 1 = second page)

**WHERE TO PLACE FIELDS**:
Look for these visual cues:
- "Signature:" followed by a line → place signature field ON the line
- "Date:" with underscores or line → place date field there
- "Print Name:" with space → place name field there
- Empty boxes or checkboxes → place checkbox fields there

**ANTI-HALLUCINATION CONSTRAINTS (CRITICAL)**:
- Only place a field if you can clearly see a writable target (line, underscore run, empty box, or obvious blank input area)
- Do NOT invent fields for narrative/body text
- If unsure, omit the field entirely
- Prefer placements that align with these extracted structural signals:
${visionSupportData}
- Return confidence (0..1) for each field and keep only high-confidence placements

**BE PRECISE**:
- Place the bounding box exactly where someone would write/sign
- If there's a line for signature, the box should cover that line
- Don't place fields on labels - place them on the writable area
- Make signature boxes wide enough (at least 0.3 width ratio)
- Make date boxes appropriate size (around 0.15 width)

**FIELD TYPES TO DETECT**:
- signature: Where someone signs
- date: Date fields
- name: Printed name  
- initial: Initial boxes
- checkbox: Check boxes
- text: Other text input

**SIGNER ROLES**:
Assign fields to: volunteer, parent, guardian, witness (based on waiver language)

Also return signerRoles with roleKey/label/required. Include all distinct signer sections.

**MULTI-PAGE HANDLING**:
- This PDF has ${pageCount} page(s)
- pageIndex is 0-based: page 1 = pageIndex 0, page 2 = pageIndex 1, etc.
- Fields on different pages should have different pageIndex values
- Make sure to check ALL pages for signature/form fields

Page dimensions:
${JSON.stringify(pageDimensions)}

Return only high-confidence fields that you can clearly see in the PDF.`,
                },
                {
                  type: "file",
                  data: pdfBytes,
                  mediaType: "application/pdf",
                },
              ],
            },
          ],
          temperature: 0,
        });
        await trackedVisionFallback.logUsage({
          promptTokens: fallback.usage.inputTokens,
          completionTokens: fallback.usage.outputTokens,
          latencyMs: Date.now() - visionFallbackStartedAt,
        });

        const minVisionConfidence = strictHallucinationGuard
          ? isLiteModel
            ? 0.55
            : 0.5
          : 0.3;
        diagnostics.visionFieldsRaw = fallback.output.fields.length;
        const confidenceFilteredVisionFields = fallback.output.fields.filter(
          (field) => {
            const confidence = safeNumber(field.confidence, 1);
            return confidence >= minVisionConfidence;
          },
        );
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

        if (
          fallback.output.signerRoles &&
          fallback.output.signerRoles.length > 0
        ) {
          normalizedSignerRoles = normalizeSignerRoles([
            ...normalizedSignerRoles,
            ...fallback.output.signerRoles,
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

    // Normalize signer roles (computed above)

    diagnostics.finalFieldCount = normalizedFields.length;

    const shouldIncludeDiagnostics =
      includeDiagnostics && process.env.NODE_ENV !== "production";

    return NextResponse.json({
      success: true,
      analysis: {
        pageCount,
        pageDimensions,
        signerRoles: normalizedSignerRoles,
        fields: normalizedFields,
        summary: structured.summary,
        recommendations: structured.recommendations,
        ...(shouldIncludeDiagnostics ? { diagnostics } : {}),
      },
    });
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
