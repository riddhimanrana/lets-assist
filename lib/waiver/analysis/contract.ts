import { z } from "zod";
import { WAIVER_FIELD_TYPES as FIELD_TYPES } from "@/types/waiver-definitions";
import type { DetectedWaiverField } from "../detection-backfill";
export const DEFAULT_STRICT_HALLUCINATION_GUARD = true;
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

export const WaiverClassificationSchema = z.object({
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

export const VisionFallbackSchema = z.object({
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

export interface PageDimension {
  pageIndex: number;
  width: number;
  height: number;
}

export type ParsedField = DetectedWaiverField;
export type SelectedField = z.infer<typeof SelectedFieldSchema>;
export type VisionDetectedField = z.infer<typeof VisionDetectedFieldSchema>;
export type ParsedRole = z.infer<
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
