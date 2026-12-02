import { describe, expect, mock, test } from "bun:test";
import {
  DEFAULT_ATTENDANCE_SHEET_OPTIONS,
  layoutAttendanceSheet,
} from "./sheet-layout";
import type { FormFieldDefinition, FormSchema } from "@/lib/forms/engine";

// The module is server-only; the marker throws outside Next's server runtime.
mock.module("server-only", () => ({}));

const { attendanceGroupFields, attendanceGroupValue } =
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
        options: options("Students", "Adults"),
      },
      {
        key: "shirt",
        label: "Shirt size",
        options: options("Small", "Medium", "Large"),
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

  test("keeps option values and the complete trimmed label until layout", () => {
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
    expect(field.options).toEqual([
      { value: "padded", label: "Students" },
      { value: "long", label: long },
    ]);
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

describe("attendanceGroupValue", () => {
  const form = schema([
    unit,
    shirt,
    { key: "nickname", label: "Nickname", type: "text" },
  ]);

  test("resolves answers stored by value or by label to the same stable value", () => {
    expect(attendanceGroupValue(form, "unit", { unit: "students" })).toBe(
      "students",
    );
    expect(attendanceGroupValue(form, "unit", { unit: "Adults" })).toBe(
      "adults",
    );
    expect(
      attendanceGroupValue(form, "shirt", {
        unit: "students",
        shirt: "medium",
      }),
    ).toBe("medium");
  });

  test("an exact stored value wins; an ambiguous historical label stays ungrouped", () => {
    const form = schema([
      {
        ...unit,
        options: [
          { value: "first", label: "second" },
          { value: "second", label: "Volunteers" },
          { value: "third", label: "Volunteers" },
        ],
      },
    ]);
    expect(attendanceGroupValue(form, "unit", { unit: "second" })).toBe(
      "second",
    );
    expect(attendanceGroupValue(form, "unit", { unit: "Volunteers" })).toBe("");
  });

  test("an answer that is no longer an option is not printed", () => {
    expect(attendanceGroupValue(form, "unit", { unit: "Venturers" })).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: "STUDENTS" })).toBe("");
  });

  test("a free-text answer never becomes a heading", () => {
    expect(
      attendanceGroupValue(form, "nickname", { nickname: "Fictional Text" }),
    ).toBe("");
  });

  test("missing, blank and non-text answers yield no label", () => {
    expect(attendanceGroupValue(form, "unit", {})).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: "" })).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: "   " })).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: ["students"] })).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: 1 })).toBe("");
    expect(attendanceGroupValue(form, "unit", { unit: null })).toBe("");
  });

  test("missing schema, response data or question yield no label", () => {
    expect(attendanceGroupValue(null, "unit", { unit: "students" })).toBe("");
    expect(attendanceGroupValue(undefined, "unit", { unit: "students" })).toBe(
      "",
    );
    expect(attendanceGroupValue(form, "unit", null)).toBe("");
    expect(attendanceGroupValue(form, "unit", "students")).toBe("");
    expect(attendanceGroupValue(form, "removed", { removed: "students" })).toBe(
      "",
    );
  });

  test("long and padded labels do not alter the option identity", () => {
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
    const value = attendanceGroupValue(padded, "unit", { unit: "leaders" });
    expect(value).toBe("leaders");
    expect(attendanceGroupFields(padded)[0].options[0]).toEqual({
      value,
      label: long,
    });
  });
});

test("options sharing the first 40 characters print each volunteer on just their own list", () => {
  const prefix = "Community volunteering team for the annual trail cleanup";
  const choices = [
    { value: "west", label: prefix + " West" },
    { value: "east", label: prefix + " East" },
  ];
  const form = schema([{ ...unit, options: choices }]);
  const [field] = attendanceGroupFields(form);
  const people = [
    {
      name: "East Volunteer",
      group: attendanceGroupValue(form, unit.key, { unit: choices[1].label }),
    },
    {
      name: "West Volunteer",
      group: attendanceGroupValue(form, unit.key, { unit: choices[0].value }),
    },
  ];
  const layout = layoutAttendanceSheet(
    people,
    {
      ...DEFAULT_ATTENDANCE_SHEET_OPTIONS,
      grouped: true,
      walkInLines: 0,
      sort: "first_name",
    },
    field.options,
  );
  expect(layout.nameLines).toBe(2);
  expect(
    layout.pages.map((page) => page.blocks[0].lines.map((line) => line.name)),
  ).toEqual([["West Volunteer"], ["East Volunteer"]]);
  expect(layout.pages[0].blocks[0].title).toEndWith("West · 1");
  expect(layout.pages[1].blocks[0].title).toEndWith("East · 1");
});
