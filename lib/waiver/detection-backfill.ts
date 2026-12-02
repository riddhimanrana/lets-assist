import type { CandidateArea } from "./candidate-detection";
import {
  detectCheckboxCandidates,
  type CheckboxCandidate,
} from "./checkbox-detection";
import { getRelevantSignerRole } from "./signer-role-match";
import type { DetectedLabel } from "./label-detection";
import type { PdfTextExtractionResult, PdfTextItem } from "./pdf-text-extract";

/** Same shape as the analysis route's normalized field (PDF points). */
export interface DetectedWaiverField {
  fieldType:
    | "signature"
    | "name"
    | "date"
    | "email"
    | "phone"
    | "address"
    | "text"
    | "checkbox"
    | "radio"
    | "dropdown"
    | "initial";
  label: string;
  signerRole: string;
  pageIndex: number;
  boundingBox: { x: number; y: number; width: number; height: number };
  required: boolean;
  notes?: string;
}

export interface DetectedSignerRole {
  roleKey: string;
  label: string;
  required: boolean;
  description?: string;
}

type FieldType = DetectedWaiverField["fieldType"];

/**
 * The field a label asks for. A parent/guardian label names a person, so its
 * own wording decides between signature, printed name, date and contact.
 */
export function labelFieldType(
  label: Pick<DetectedLabel, "type" | "text">,
): FieldType | null {
  const text = label.text.toLowerCase();
  switch (label.type) {
    case "signature":
    case "witness":
      return "signature";
    case "printed_name":
      return "name";
    case "date":
      return "date";
    case "initials":
      return "initial";
    case "email":
      return "email";
    case "phone":
      return "phone";
    case "parent_guardian":
      if (/\bsignature\b|\bsign\b/.test(text)) return "signature";
      if (/\bname\b/.test(text)) return "name";
      if (/\bdate\b/.test(text)) return "date";
      if (/\be-?mail\b/.test(text)) return "email";
      if (/\b(phone|cell|mobile|telephone)\b/.test(text)) return "phone";
      // A bare "PARENT / GUARDIAN" heading names a section, not a line.
      return null;
    default:
      return null;
  }
}

/**
 * Labels for per-page coverage limits, with guardian labels counted as the
 * field they ask for and each detected checkbox counted as a checkbox label.
 */
export function coverageLabels(
  labels: DetectedLabel[],
  checkboxes: CheckboxCandidate[],
): { type: string; pageIndex: number }[] {
  const byFieldType: Partial<Record<FieldType, string>> = {
    signature: "signature",
    name: "printed_name",
    date: "date",
    initial: "initials",
    email: "email",
    phone: "phone",
    address: "address",
  };
  return [
    ...labels.map((label) => {
      const fieldType = labelFieldType(label);
      return {
        type: (fieldType && byFieldType[fieldType]) || label.type,
        pageIndex: label.pageIndex,
      };
    }),
    ...checkboxes.map((box) => ({
      type: "checkbox",
      pageIndex: box.pageIndex,
    })),
  ];
}

const PARTICIPANT_ROLE = /\b(volunteer|participant|student)\b/i;
const GUARDIAN_ROLE = /parent|guardian|legal\s+representative/i;
const AGE_CONDITION =
  /\b(?:under|younger\s+than|below|less\s+than)\s+(?:the\s+age\s+of\s+)?(?:18|eighteen)\b|\bminors?\b(?!\s+(?:injur|cuts?|scrapes?|bruis))|\bage\s+of\s+majority\b|\bif\s+(?:the\s+)?(?:volunteer|participant|signer|student)\s+is\s+(?:a\s+)?minor\b/gi;
const PROXIMITY = 160;

/**
 * True when the waiver says the guardian block applies only to minors, for
 * example "If the volunteer is under 18:" above the guardian lines.
 */
export function guardianIsAgeConditional(textItems: PdfTextItem[]): boolean {
  const ordered = [...textItems].sort(
    (a, b) => a.pageIndex - b.pageIndex || b.y - a.y || a.x - b.x,
  );
  const text = ordered.map((item) => item.text).join(" ");
  for (const match of text.matchAll(AGE_CONDITION)) {
    const start = Math.max(0, (match.index ?? 0) - PROXIMITY);
    const window = text.slice(
      start,
      (match.index ?? 0) + match[0].length + PROXIMITY,
    );
    if (/\b(parent|guardian)\b/i.test(window)) return true;
  }
  return false;
}

/**
 * A guardian who signs only for minors is not required for every volunteer.
 * Marking the role optional uses the existing signing model: adult volunteers
 * can skip that signer's steps, and the organizer can switch it back on.
 */
export function applyConditionalGuardianRequirement<
  Role extends DetectedSignerRole,
>(roles: Role[], textItems: PdfTextItem[]): Role[] {
  if (!roles.some((role) => isGuardianRole(role))) return roles;
  if (!guardianIsAgeConditional(textItems)) return roles;
  return roles.map((role) =>
    isGuardianRole(role) && role.required
      ? {
          ...role,
          required: false,
          description:
            "Only needed when the volunteer is a minor, as the waiver states.",
        }
      : role,
  );
}

function isGuardianRole(role: Pick<DetectedSignerRole, "roleKey" | "label">) {
  return GUARDIAN_ROLE.test(role.roleKey) || GUARDIAN_ROLE.test(role.label);
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  const x = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const y = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (x <= 0 || y <= 0) return false;
  return x * y >= 0.3 * Math.min(a.width * a.height, b.width * b.height);
}

const BACKFILL_MIN_SCORE = 0.7;

type SignerLabel = Pick<DetectedLabel, "type" | "text" | "pageIndex" | "rect">;

function namesAnotherSigner(label: SignerLabel) {
  return label.type === "witness" || PARTICIPANT_ROLE.test(label.text);
}

/** Resolve a printed label from its own wording, adjacent signature, or column. */
export function belongsToGuardian(
  label: SignerLabel,
  labels: SignerLabel[],
): boolean {
  if (label.type === "parent_guardian") return true;
  if (namesAnotherSigner(label)) return false;

  let previous: SignerLabel | undefined;
  let above: SignerLabel | undefined;
  for (const other of labels) {
    if (other.pageIndex !== label.pageIndex) continue;
    const dy = other.rect.y - label.rect.y;
    const gap = label.rect.x - (other.rect.x + other.rect.width);
    if (
      Math.abs(dy) < 6 &&
      gap >= 0 &&
      (!previous || previous.rect.x < other.rect.x)
    ) {
      previous = other;
    }
    if (
      dy >= 6 &&
      dy <= 220 &&
      Math.abs(other.rect.x - label.rect.x) < 24 &&
      (other.type === "parent_guardian" || namesAnotherSigner(other)) &&
      (!above || other.rect.y < above.rect.y)
    ) {
      above = other;
    }
  }

  // PDFs sometimes split "Parent / Guardian" and "Signature:" into adjacent text items.
  if (
    previous?.type === "parent_guardian" &&
    !labelFieldType(previous) &&
    label.rect.x - (previous.rect.x + previous.rect.width) <= 24
  )
    return true;

  // A date printed after a signature follows that signature's signer. A nearer
  // signature in the other column takes precedence over any earlier one.
  if (
    label.type === "date" &&
    previous &&
    labelFieldType(previous) === "signature"
  ) {
    return belongsToGuardian(previous, labels);
  }
  return above?.type === "parent_guardian";
}

/**
 * Adds labelled lines and checkboxes the model skipped. Only lines with a
 * clear field label to their left qualify, so narrative text never becomes a
 * field. Guardian lines go to the guardian role when one exists.
 */
export function backfillLabelledFields({
  fields,
  candidates,
  labels,
  checkboxes,
  roles,
  defaultRole,
}: {
  fields: DetectedWaiverField[];
  candidates: CandidateArea[];
  labels: DetectedLabel[];
  checkboxes: CheckboxCandidate[];
  roles: DetectedSignerRole[];
  defaultRole: string;
}): DetectedWaiverField[] {
  const labelById = new Map(labels.map((label) => [label.id, label]));
  const guardianRole = roles.find(isGuardianRole)?.roleKey;
  // The model can list the guardian first on a two-column form.
  const primaryRole =
    defaultRole === guardianRole
      ? (roles.find(
          (role) =>
            !isGuardianRole(role) &&
            PARTICIPANT_ROLE.test(
              role.roleKey.replaceAll("_", " ") + " " + role.label,
            ),
        )?.roleKey ?? defaultRole)
      : defaultRole;
  const result = [...fields];
  const covered = (
    pageIndex: number,
    rect: DetectedWaiverField["boundingBox"],
  ) =>
    result.some(
      (field) =>
        field.pageIndex === pageIndex && overlaps(field.boundingBox, rect),
    );

  for (const candidate of candidates) {
    if (candidate.source !== "right_of_label") continue;
    if (candidate.score < BACKFILL_MIN_SCORE) continue;
    const label = candidate.nearbyLabelIds
      .map((id) => labelById.get(id))
      .find(Boolean);
    if (!label) continue;
    const fieldType = labelFieldType(label);
    if (!fieldType || covered(candidate.pageIndex, candidate.rect)) continue;
    const signerRole =
      guardianRole && belongsToGuardian(label, labels)
        ? guardianRole
        : getRelevantSignerRole(label.type, roles, primaryRole);
    result.push({
      fieldType,
      label: label.text.trim(),
      signerRole,
      pageIndex: candidate.pageIndex,
      boundingBox: { ...candidate.rect },
      required: fieldType === "signature",
      notes: "Added from a labelled line the model did not select",
    });
  }

  for (const box of checkboxes) {
    if (box.label.split(/\s+/).filter(Boolean).length < 3) continue;
    if (covered(box.pageIndex, box.rect)) continue;
    result.push({
      fieldType: "checkbox",
      label: box.label,
      signerRole: primaryRole,
      pageIndex: box.pageIndex,
      boundingBox: { ...box.rect },
      required: false,
      notes: "Added from a printed checkbox",
    });
  }
  return result;
}

/** Checkbox candidates from an extraction's text and drawn boxes. */
export function detectPdfCheckboxes(
  extraction: Pick<PdfTextExtractionResult, "success" | "textItems" | "boxes">,
): CheckboxCandidate[] {
  if (!extraction.success) return [];
  return detectCheckboxCandidates(extraction.textItems, extraction.boxes ?? []);
}

/** Checkbox candidates in the analysis route's selectable-candidate shape. */
export function checkboxSelectableCandidates(checkboxes: CheckboxCandidate[]) {
  return checkboxes.map((box) => ({
    id: box.id,
    pageIndex: box.pageIndex,
    rect: box.rect,
    typeHint: "checkbox",
    score: 0.8,
    source: "checkbox" as const,
    nearbyLabelTypes: [],
    required: false,
    label: box.label,
  }));
}

/**
 * The deterministic pass after the model answers: optional guardians for
 * minors-only blocks, then labelled lines and checkboxes the model skipped.
 */
export function completeDetection<Role extends DetectedSignerRole>(input: {
  fields: DetectedWaiverField[];
  roles: Role[];
  textItems: PdfTextItem[];
  candidates: CandidateArea[];
  labels: DetectedLabel[];
  checkboxes: CheckboxCandidate[];
  defaultRole: string;
}): { fields: DetectedWaiverField[]; roles: Role[] } {
  const roles = applyConditionalGuardianRequirement(
    input.roles,
    input.textItems,
  );
  return {
    roles,
    fields: backfillLabelledFields({ ...input, roles }),
  };
}
