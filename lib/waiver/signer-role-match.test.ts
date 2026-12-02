import { expect, test } from "bun:test";
import { getRelevantSignerRole } from "./signer-role-match";

const roles = [
  { roleKey: "volunteer", label: "Volunteer" },
  { roleKey: "parent_guardian", label: "Parent/Guardian" },
  { roleKey: "witness", label: "Witness" },
];

test("guardian and witness labels go to their roles; others use the default", () => {
  expect(getRelevantSignerRole("parent_guardian", roles, "volunteer")).toBe(
    "parent_guardian",
  );
  expect(getRelevantSignerRole("witness", roles, "volunteer")).toBe("witness");
  expect(getRelevantSignerRole("date", roles, "volunteer")).toBe("volunteer");
  expect(
    getRelevantSignerRole("parent_guardian", roles.slice(0, 1), "volunteer"),
  ).toBe("volunteer");
});
