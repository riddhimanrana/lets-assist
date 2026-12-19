import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  isReservedOrganizationSlug,
  usernameUnavailableMessage,
} from "@/lib/organization/reserved-slugs";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const CREATE_FORM = "app/organization/create/OrganizationCreator.tsx";
const EDIT_FORM = "app/organization/[id]/settings/EditOrganizationForm.tsx";

import {
  organizationAddressCheck,
  organizationAddressSchema,
  orgCreationSchema,
} from "@/lib/organization/profile-fields";

describe("organization address checks in the shared profile fields", () => {
  test("both forms use the shared hint and block reserved names before availability and submission", () => {
    for (const file of [CREATE_FORM, EDIT_FORM])
      expect(read(file)).toContain("<OrganizationProfileFields");
    for (const name of ["join", "create", " JOIN ", "ｃｒｅａｔｅ"]) {
      for (const current of [undefined, "old-club"]) {
        expect(organizationAddressCheck(name, current)).toEqual({
          kind: "invalid",
          message: usernameUnavailableMessage(true),
        });
        const schema = current
          ? organizationAddressSchema(current)
          : orgCreationSchema.shape.username;
        const result = schema.safeParse(name);
        expect(result.error?.issues[0].message).toBe(
          usernameUnavailableMessage(true),
        );
      }
    }
  });

  test("unchanged legacy handles stay editable and never need an availability query", () => {
    for (const original of ["current-club", "Legacy.Name", "create"]) {
      expect(organizationAddressCheck(original, original)).toEqual({
        kind: "unchanged",
      });
      expect(organizationAddressSchema(original).parse(original)).toBe(
        original,
      );
      expect(organizationAddressCheck("new-group", original)).toEqual({
        kind: "check",
      });
      expect(organizationAddressCheck("bad..slug", original).kind).toBe(
        "invalid",
      );
    }
  });

  test("neither form re-declares the reserved set or the unavailable copy locally", () => {
    for (const path of [CREATE_FORM, EDIT_FORM]) {
      const source = read(path);
      expect(source).not.toContain("RESERVED_ORGANIZATION_SLUGS = ");
      expect(source).not.toContain("function usernameUnavailableMessage");
      expect(source).not.toContain('"That username is reserved');
      expect(source).not.toContain('"Username is already taken"');
    }
  });
});

/**
 * A username can be unavailable because it is taken or because it is
 * reserved -- two different facts that need two different messages. The edit
 * form's submit handler used to call both cases "already taken", which is
 * false for the reserved case: no amount of retrying, and no alternative
 * case or whitespace spelling, makes a reserved slug available.
 */
describe("organization username unavailable copy", () => {
  test("usernameUnavailableMessage returns the reserved message only for the reserved case", () => {
    expect(usernameUnavailableMessage(true)).toBe(
      "That username is reserved and can't be used",
    );
    expect(usernameUnavailableMessage(false)).toBe("Username is already taken");
  });

  test("the reserved message is the truthful one for every reserved spelling", () => {
    for (const value of ["create", "JOIN", "  Create  ", "ｊｏｉｎ"]) {
      expect(isReservedOrganizationSlug(value)).toBe(true);
      expect(
        usernameUnavailableMessage(isReservedOrganizationSlug(value)),
      ).toBe("That username is reserved and can't be used");
    }
  });

  test("an ordinary unavailable username still reports the taken message", () => {
    for (const value of ["creators", "joint-venture", "lets-assist"]) {
      expect(isReservedOrganizationSlug(value)).toBe(false);
      expect(
        usernameUnavailableMessage(isReservedOrganizationSlug(value)),
      ).toBe("Username is already taken");
    }
  });

  test("the create and edit Server Actions return the shared copy, not their own literals", () => {
    for (const path of [
      "app/organization/create/actions.ts",
      "app/organization/[id]/settings/server/profile.ts",
    ]) {
      const source = read(path);
      expect(source).toMatch(
        /import\s*\{[^}]*\busernameUnavailableMessage\b[^}]*\}\s*from\s*"@\/lib\/organization\/reserved-slugs"/u,
      );
      expect(source).toContain("usernameUnavailableMessage(true)");
      expect(source).not.toContain('"That username is reserved');
    }
  });
});
