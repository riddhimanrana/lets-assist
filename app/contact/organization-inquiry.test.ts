import { expect, test } from "bun:test";
import {
  fieldLimits,
  inquirySubject,
  organizationEmail,
  prepareInquiry,
  volunteerRanges,
} from "./organization-inquiry";

function inquiry(overrides: Record<string, string> = {}) {
  const data = new FormData();
  for (const [name, value] of Object.entries({
    name: "  Zoë Li ",
    email: "zoe+coordinator@fictional.test",
    organization: "Garden & Orchard",
    volunteers: volunteerRanges[2],
    goals: "Plan a harvest\nWork with local schools.",
    source: "",
    ...overrides,
  }))
    data.set(name, value);
  return prepareInquiry(data);
}
test("the mail app receives just the reviewed text, a fixed recipient and fixed subject", () => {
  const goals =
    "¿Fechas? #2&bcc=unrelated@example.test\r\nWe need 20% more volunteers. 🌱";
  const result = inquiry({
    goals,
    source: "Local club",
    organization: "Community?bcc=another@example.test",
  });
  if (!("message" in result) || !result.message.mailto)
    throw new Error("Expected a ready draft");
  const url = new URL(result.message.mailto);
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe(organizationEmail);
  expect(url.hash).toBe("");
  expect([...url.searchParams.keys()]).toEqual(["subject", "body"]);
  expect(url.searchParams.get("subject")).toBe(inquirySubject);
  expect(url.searchParams.get("body")).toBe(
    result.message.body.replaceAll("\n", "\r\n"),
  );
  expect(url.searchParams.get("body")).toContain(goals);
  expect(result.message.body).toContain("How we found you — Local club");
  expect(result.message.body).toContain("I’m Zoë Li");
  expect(result.message.body).toContain("zoe+coordinator@fictional.test");
});
test("a long draft is always available to copy in full", () => {
  const goals = "人".repeat(fieldLimits.goals);
  const result = inquiry({ goals });
  if (!("message" in result)) throw new Error("Expected a draft");
  expect(result.message.mailto).toBeNull();
  expect(result.message.body).toContain(goals);
  expect(result.message.body).toContain("zoe+coordinator@fictional.test");
  expect(result.message.body).not.toContain("How we found you");
});
test("required, incomplete, forged and oversized answers remain editable", () => {
  for (const field of [
    "name",
    "organization",
    "email",
    "volunteers",
    "goals",
  ]) {
    expect(inquiry({ [field]: "    " })).toMatchObject({ field });
  }
  expect(inquiry({ email: "missing-domain@" })).toMatchObject({
    field: "email",
  });
  expect(inquiry({ volunteers: "anything" })).toMatchObject({
    field: "volunteers",
  });
  for (const [field, limit] of Object.entries(fieldLimits)) {
    expect(inquiry({ [field]: "x".repeat(limit + 1) })).toMatchObject({
      field,
    });
  }
  expect(inquiry({ volunteers: "Still planning" })).toHaveProperty("message");
});
