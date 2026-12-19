import { expect, test } from "bun:test";
import {
  orgCreationSchema,
  organizationWebsiteSchema,
  suggestOrganizationUsername,
  USERNAME_MAX_LENGTH,
} from "./profile-fields";
import { validateOrganizationUsername } from "./username";
import { isReservedOrganizationSlug } from "./reserved-slugs";

test("organization addresses are editable, readable suggestions without reserved paths", () => {
  expect(suggestOrganizationUsername(" St. Mary’s   Food Bank ")).toBe(
    "st-marys-food-bank",
  );
  expect(suggestOrganizationUsername("Café & Books")).toBe("cafe-books");
  expect(suggestOrganizationUsername("Join")).toBe("join-group");
  expect(suggestOrganizationUsername("🪴🌟")).toBe("");
  for (const name of [
    "",
    "Jo",
    "create",
    "create-",
    "JOIN",
    "例示",
    "école",
    "A\nB",
    "💚",
    "'Kids’ Club",
    "–-- Volunteer",
    "x".repeat(50),
  ]) {
    const value = suggestOrganizationUsername(name);
    if (value) {
      expect(value.length).toBeLessThanOrEqual(USERNAME_MAX_LENGTH);
      expect(validateOrganizationUsername(value).ok).toBe(true);
      expect(isReservedOrganizationSlug(value)).toBe(false);
      expect(suggestOrganizationUsername(value)).toBe(value);
    }
  }
});

test("organization forms accept ordinary website addresses without accepting arbitrary URLs", () => {
  expect(
    organizationWebsiteSchema.parse(" school.example.org/volunteer "),
  ).toBe("https://school.example.org/volunteer");
  expect(organizationWebsiteSchema.parse("")).toBe("");
  expect(organizationWebsiteSchema.parse("http://www.example.org")).toBe(
    "http://www.example.org",
  );
  for (const invalid of [
    "javascript:alert(1)",
    "ftp://example.org",
    "https://",
    "https://owner:password@example.org",
    "https://example.org/@a b",
    "example",
    "example..org",
    "//example.org",
    "https:///example.org",
    "user@example.org",
    ".org",
    "example.org/" + "x".repeat(93),
  ]) {
    expect(organizationWebsiteSchema.safeParse(invalid).success, invalid).toBe(
      false,
    );
  }
});

test("the creation schema trims empty padding and preserves the chosen member visibility", () => {
  const profile = {
    name: "  Youth volunteers ",
    username: "volunteer-hub",
    description: " We volunteer twice a month. ",
    website: "",
    type: "school",
    showMembersPublicly: false,
    logoUrl: null,
  };
  expect(orgCreationSchema.parse(profile)).toMatchObject({
    name: "Youth volunteers",
    description: "We volunteer twice a month.",
    showMembersPublicly: false,
  });
  for (const field of [
    { username: "create" },
    { type: "admin" },
    { name: "   " },
    { description: "  short    " },
    { showMembersPublicly: "false" },
  ])
    expect(orgCreationSchema.safeParse({ ...profile, ...field }).success).toBe(
      false,
    );
});
