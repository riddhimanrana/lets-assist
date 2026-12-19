import { safeConsole } from "@/lib/safe-console";
import { getCustomPlacementFieldSize } from "@/lib/waiver/custom-field-config";
import type { CandidateArea } from "@/lib/waiver/candidate-detection";
import type { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import { WAIVER_FIELD_TYPES as FIELD_TYPES } from "@/types/waiver-definitions";
import type {
  PageDimension,
  SelectableCandidate,
  ParsedField,
  ParsedRole,
  SelectedField,
  VisionDetectedField,
} from "./contract";
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function safeNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function appendFieldNote(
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

export function getIou(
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

export function defaultLabelForType(fieldType: (typeof FIELD_TYPES)[number]) {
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

export function buildFallbackFieldsFromCandidates(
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

export function buildSelectableCandidates(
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

    // deterministically prioritize widgets on score ties.
    if (a.source === "widget" && b.source !== "widget") return -1;
    if (b.source === "widget" && a.source !== "widget") return 1;

    return a.id.localeCompare(b.id);
  });
}

export function mapSelectionsToFields(
  selections: SelectedField[],
  selectableCandidates: SelectableCandidate[],
): ParsedField[] {
  const shouldLogWarnings = process.env.NODE_ENV !== "test";
  const candidateById = new Map(selectableCandidates.map((c) => [c.id, c]));

  const mapped = selections.map((selection) => {
    const selected = candidateById.get(selection.candidateId);
    if (!selected) {
      if (shouldLogWarnings) {
        safeConsole.warn("Waiver analysis skipped an unknown candidate");
      }
      return null;
    }

    // Validate candidate has finite coordinates (reject NaN/Infinity)
    // Note: Negative coordinates are allowed here - normalization will fix them
    const hasValidCoordinates =
      Number.isFinite(selected.rect.x) &&
      Number.isFinite(selected.rect.y) &&
      Number.isFinite(selected.rect.width) &&
      Number.isFinite(selected.rect.height);

    if (!hasValidCoordinates) {
      if (shouldLogWarnings) {
        safeConsole.warn(
          "Waiver analysis skipped a candidate with invalid coordinates",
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

export function mapWidgetsToFields(widgets: DetectedPdfField[]): ParsedField[] {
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

export function mapVisionFallbackFields(
  fields: VisionDetectedField[],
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

export function mergeFieldsPreferWidgets(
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

export function normalizePageIndex(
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
export function normalizeFieldsForOverlay(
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

    // No y-axis flipping - coordinates are already in bottom-left PDF space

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

export function normalizeSignerRoles(roles: ParsedRole[]): ParsedRole[] {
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
