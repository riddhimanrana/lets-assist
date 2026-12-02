import { describe, expect, test } from "bun:test";
import { findLabels } from "./label-detection";

function typeOf(text: string) {
  const [label] = findLabels([
    { text, x: 54, y: 500, width: 120, height: 10, pageIndex: 0 },
  ]);
  return label?.type ?? "other";
}

describe("waiver label detection", () => {
  test("labels that end in name produce a name candidate", () => {
    expect(typeOf("Volunteer Full Name:")).toBe("printed_name");
    expect(typeOf("Emergency Contact Name:")).toBe("printed_name");
    expect(typeOf("Student Name")).toBe("printed_name");
  });

  test("existing name, signature, date and guardian labels keep their types", () => {
    expect(typeOf("Print Name:")).toBe("printed_name");
    expect(typeOf("Name:")).toBe("printed_name");
    expect(typeOf("Volunteer Signature:")).toBe("signature");
    expect(typeOf("Date of Birth:")).toBe("date");
    expect(typeOf("Parent/Guardian Printed Name:")).toBe("parent_guardian");
  });

  test("sentences that mention a name are not labels", () => {
    expect(
      typeOf(
        "I agree that the organization may use my name in its newsletters.",
      ),
    ).toBe("other");
    expect(typeOf("Write the name of the park and the trail you cleared")).toBe(
      "other",
    );
  });
});
