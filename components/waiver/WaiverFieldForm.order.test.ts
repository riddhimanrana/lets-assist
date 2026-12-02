import { describe, expect, test } from "bun:test";
import type { WaiverDefinitionField } from "@/types/waiver-definitions";
import { orderWaiverFormFields, waiverFieldDomId } from "./WaiverFieldForm";

function field(
  key: string,
  x: number,
  y: number,
  extra: Partial<WaiverDefinitionField> = {},
): WaiverDefinitionField {
  return {
    field_key: key,
    field_type: "text",
    label: key,
    required: false,
    source: "custom_overlay",
    pdf_field_name: null,
    page_index: 0,
    rect: { x, y, width: 120, height: 14 },
    signer_role_key: "volunteer",
    meta: null,
    ...extra,
  } as WaiverDefinitionField;
}

describe("waiver signer form fields", () => {
  test("follow the page from top to bottom and left to right", () => {
    // PDF rects use a bottom-left origin: larger y is higher on the page.
    const ordered = orderWaiverFormFields([
      field("signed_date", 450, 400, { field_type: "date" }),
      field("photo_consent", 56, 468, { field_type: "checkbox" }),
      field("date_of_birth", 398, 534),
      field("full_name", 159, 564, { field_type: "name" }),
      field("phone", 133, 534),
      field("guardian_date", 450, 304, { signer_role_key: "parent_guardian" }),
      field("signature", 157, 400, { field_type: "signature" }),
      field("page_two", 54, 700, { page_index: 1 }),
    ]);
    expect(ordered.map((f) => f.field_key)).toEqual([
      "full_name",
      "phone",
      "date_of_birth",
      "photo_consent",
      "signed_date",
      "guardian_date",
      "page_two",
    ]);
  });

  test("filter by signer and exclude signatures", () => {
    const ordered = orderWaiverFormFields(
      [
        field("a", 0, 500),
        field("b", 0, 400, { signer_role_key: "parent_guardian" }),
        field("c", 0, 300, { field_type: "signature" }),
      ],
      "volunteer",
    );
    expect(ordered.map((f) => f.field_key)).toEqual(["a"]);
  });

  test("stored fields without an id still get a stable, defined DOM id", () => {
    expect(waiverFieldDomId(field("ai_1_9", 0, 0))).toBe("field-ai_1_9");
    expect(waiverFieldDomId(field("k", 0, 0, { id: "row-1" }))).toBe(
      "field-row-1",
    );
  });
});
