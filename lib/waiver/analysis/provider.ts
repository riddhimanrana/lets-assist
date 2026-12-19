import "server-only";
import { generateText, Output } from "ai";
import { prepareTrackedAiCall } from "@/lib/ai/with-ai-tracking";
import type { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import type { PdfTextItem } from "../pdf-text-extract";
import type { DetectedLabel } from "../label-detection";
import {
  WaiverClassificationSchema,
  VisionFallbackSchema,
  type PageDimension,
  type SelectableCandidate,
} from "./contract";

type AnalysisInput = {
  pdfBytes: Buffer;
  pageDimensions: PageDimension[];
  labels: DetectedLabel[];
  selectableCandidates: SelectableCandidate[];
  selectedModel: string;
  posthogDistinctId?: string;
};

export async function classifyCandidates({
  textItems,
  widgets,
  pageDimensions,
  labels,
  selectableCandidates,
  pdfBytes,
  selectedModel,
  posthogDistinctId,
}: AnalysisInput & { textItems: PdfTextItem[]; widgets: DetectedPdfField[] }) {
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
   - date: Where a date goes\x20\x20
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
  return result.output;
}

export async function locateFields({
  pageDimensions,
  labels,
  selectableCandidates,
  pdfBytes,
  selectedModel,
  posthogDistinctId,
}: AnalysisInput) {
  const pageCount = pageDimensions.length;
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
- y: distance from TOP edge (0 = top, increases down)\x20\x20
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
- name: Printed name\x20\x20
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
  return fallback.output;
}
