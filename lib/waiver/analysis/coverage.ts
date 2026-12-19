import { getRelevantSignerRole } from "@/lib/waiver/signer-role-match";
import type { WAIVER_FIELD_TYPES as FIELD_TYPES } from "@/types/waiver-definitions";
import {
  DEFAULT_STRICT_HALLUCINATION_GUARD,
  type PageDimension,
  type ParsedField,
  type ParsedRole,
  type SelectableCandidate,
} from "./contract";
import {
  appendFieldNote,
  getIou,
  defaultLabelForType,
  normalizePageIndex,
  normalizeFieldsForOverlay,
} from "./fields";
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

export function stabilizeVisionFallbackFields(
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

export function pruneFieldsByLabelCoverage({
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

export function ensurePageCoverageForLabels({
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
