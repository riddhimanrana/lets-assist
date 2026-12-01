import { describe, expect, mock, test } from "bun:test";
import type { FormFieldDefinition, FormSchema } from "@/lib/forms/engine";

// The module is server-only; the marker throws outside Next's server runtime.
mock.module("server-only", () => ({}));

const { attendanceGroupFields, attendanceGroupLabel } =
  await import("./print-roster");

function schema(...sections: FormFieldDefinition[][]): FormSchema {
  return { version: 1, sections: sections.map((fields) => ({ fields })) };
}

const options = (...labels: string[]) =>
  labels.map((label) => ({
    value: label.trim().toLowerCase().replaceAll(" ", "_"),
    label,
  }));

const unit: FormFieldDefinition = {
  key: "unit",
  label: "Student or adult?",
  type: "select",
  options: options("Students", "Adults"),
};
const shirt: FormFieldDefinition = {
  key: "shirt",
  label: "Shirt size",
  type: "radio",
  options: options("Small", "Medium", "Large"),
};

describe("attendanceGroupFields", () => {
  test("offers single-choice questions with at least two options", () => {
    expect(attendanceGroupFields(schema([unit, shirt]))).toEqual([
      {
        key: "unit",
        label: "Student or adult?",
        options: ["Students", "Adults"],
      },
      {
        key: "shirt",
        label: "Shirt size",
        options: ["Small", "Medium", "Large"],
      },
    ]);
  });

  test("collects qualifying questions from every section in form order", () => {
    const note: FormFieldDefinition = {
      key: "note",
      label: "Anything else?",
      type: "textarea",
    };
    expect(
      attendanceGroupFields(schema([shirt, note], [unit])).map(
        (field) => field.key,
      ),
    ).toEqual(["shirt", "unit"]);
  });

  test("skips free-text, multiple-answer and non-input questions", () => {
    const fields: FormFieldDefinition[] = [
      { key: "nickname", label: "Nickname", type: "text" },
      { key: "contact", label: "Email", type: "email" },
      { key: "age", label: "Age", type: "number" },
      { key: "notes", label: "Notes", type: "textarea" },
      { key: "waiver", label: "Waiver", type: "checkbox" },
      { key: "day", label: "Day", type: "date" },
      { key: "intro", label: "About you", type: "heading" },
      {
        key: "tasks",
        label: "Tasks",
        type: "multi-select",
        options: options("Setup", "Cleanup"),
      },
      // Options on a free-text field do not make it single-choice.
      {
        key: "typed",
        label: "Typed",
        type: "text",
        options: options("One", "Two"),
      },
    ];
    expect(attendanceGroupFields(schema(fields))).toEqual([]);
  });

  test("skips choice questions that cannot split a roster", () => {
    expect(
      attendanceGroupFields(
        schema([
          {
            key: "only",
            label: "Only one",
            type: "select",
            options: options("Everyone"),
          },
          { key: "empty", label: "Empty", type: "radio", options: [] },
          { key: "missing", label: "Missing", type: "select" },
        ]),
      ),
    ).toEqual([]);
  });

  test("trims option labels and caps them at forty characters", () => {
    const long = "Adult leaders and registered club committee members";
    const [field] = attendanceGroupFields(
      schema([
        {
          key: "unit",
          label: "Unit",
          type: "radio",
          options: [
            { value: "padded", label: "  Students  " },
            { value: "long", label: long },
          ],
        },
      ]),
    );
    expect(field.options).toEqual(["Students", long.slice(0, 40)]);
    expect(field.options[1]).toHaveLength(40);
  });

  test("returns nothing without a usable schema", () => {
    expect(attendanceGroupFields(null)).toEqual([]);
    expect(attendanceGroupFields(undefined)).toEqual([]);
    expect(
      attendanceGroupFields({ version: 1 } as unknown as FormSchema),
    ).toEqual([]);
    expect(attendanceGroupFields(schema())).toEqual([]);
  });
});

describe("attendanceGroupLabel", () => {
  const form = schema([
    unit,
    shirt,
    { key: "nickname", label: "Nickname", type: "text" },
  ]);

  test("prints the option label for an answer stored by value or by label", () => {
    expect(attendanceGroupLabel(form, "unit", { unit: "students" })).toBe(
      "Students",
    );
    expect(attendanceGroupLabel(form, "unit", { unit: "Adults" })).toBe(
      "Adults",
    );
    expect(
      attendanceGroupLabel(form, "shirt", {
        unit: "students",
        shirt: "medium",
      }),
    ).toBe("Medium");
  });

  test("an answer that is no longer an option is not printed", () => {
    expect(attendanceGroupLabel(form, "unit", { unit: "Venturers" })).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: "STUDENTS" })).toBe("");
  });

  test("a free-text answer never becomes a heading", () => {
    expect(
      attendanceGroupLabel(form, "nickname", { nickname: "Fictional Text" }),
    ).toBe("");
  });

  test("missing, blank and non-text answers yield no label", () => {
    expect(attendanceGroupLabel(form, "unit", {})).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: "" })).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: "   " })).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: ["students"] })).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: 1 })).toBe("");
    expect(attendanceGroupLabel(form, "unit", { unit: null })).toBe("");
  });

  test("missing schema, response data or question yield no label", () => {
    expect(attendanceGroupLabel(null, "unit", { unit: "students" })).toBe("");
    expect(attendanceGroupLabel(undefined, "unit", { unit: "students" })).toBe(
      "",
    );
    expect(attendanceGroupLabel(form, "unit", null)).toBe("");
    expect(attendanceGroupLabel(form, "unit", "students")).toBe("");
    expect(attendanceGroupLabel(form, "removed", { removed: "students" })).toBe(
      "",
    );
  });

  test("the printed label is trimmed and capped like the group options", () => {
    const long = "Adult leaders and registered club committee members";
    const padded = schema([
      {
        key: "unit",
        label: "Unit",
        type: "select",
        options: [
          { value: "leaders", label: `  ${long}  ` },
          { value: "students", label: "Students" },
        ],
      },
    ]);
    const label = attendanceGroupLabel(padded, "unit", { unit: "leaders" });
    expect(label).toBe(long.slice(0, 40));
    expect(attendanceGroupFields(padded)[0].options).toContain(label);
  });
});
