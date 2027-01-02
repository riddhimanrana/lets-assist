import { expect, test } from "bun:test";
import { contactAddress, prepareRequest } from "./organization-request";

function form() {
  const fields = new FormData();
  fields.set("organization", "  Cedar & Oak #1  ");
  fields.set("name", "Coordinator");
  fields.set("email", "team+cedar@example.test");
  fields.set("useCase", "Volunteer signup\nCalendar sync");
  return fields;
}

test("the review and email contain the same details, including optional attribution", () => {
  const fields = form();
  fields.set("heardAboutUs", "Club & friends?bcc=other@example.test");
  const draft = prepareRequest(fields, "500+")!;
  expect(draft.message).toContain("Organization: Cedar & Oak #1\n");
  expect(draft.message).toContain("Monthly volunteers: 500+");
  expect(draft.message).toContain("Club & friends?bcc=other@example.test");
  const url = new URL(draft.href!);
  expect(url.protocol).toBe("mailto:");
  expect(url.pathname).toBe(contactAddress);
  expect([...url.searchParams.keys()]).toEqual(["subject", "body"]);
  expect(url.searchParams.get("body")?.replaceAll("\r\n", "\n")).toBe(
    draft.message,
  );
});

test("blank input cannot generate a request and missing attribution is omitted", () => {
  const fields = form();
  expect(prepareRequest(fields, "")).toBeNull();
  expect(prepareRequest(fields, "Under 25")?.message).not.toContain("heard");
  for (const field of ["organization", "name", "email", "useCase"]) {
    const blank = form();
    blank.set(field, "  ");
    expect(prepareRequest(blank, "Under 25")).toBeNull();
  }
});

test("a long multilingual draft keeps the complete message for manual copy", () => {
  const fields = form();
  const details = "志愿者".repeat(200);
  fields.set("useCase", details);
  const draft = prepareRequest(fields, "25 to 99");
  expect(draft?.href).toBeNull();
  expect(draft?.message.endsWith(details)).toBe(true);
});
