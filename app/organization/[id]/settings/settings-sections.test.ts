import { describe, expect, test } from "bun:test";

import {
  SETTINGS_SECTIONS,
  resolveSettingsSection,
  settingsReturnPath,
} from "./settings-sections";

describe("organization settings sections", () => {
  test("login returns directly to the requested settings panel", () => {
    const path = "/organization/grove/settings";
    for (const section of ["invitations", "members", "plugins", "calendar"]) {
      expect(settingsReturnPath("grove", section)).toBe(
        path + "?section=" + section,
      );
    }
    for (const invalid of [
      "__proto__",
      "constructor",
      "invitations&email=other",
      ["plugins", "members"],
    ]) {
      expect(settingsReturnPath("grove", invalid)).toBe(path);
    }
  });

  test("every listed section resolves to itself", () => {
    for (const section of SETTINGS_SECTIONS) {
      expect(resolveSettingsSection(section.value)).toBe(section.value);
    }
  });

  test("the Google OAuth return sections open Integrations", () => {
    // lib/auth/google-oauth-return-routes.ts sends admins back to these two
    // values, and the calendar and sheets cards read them to show the result.
    expect(resolveSettingsSection("calendar")).toBe("integrations");
    expect(resolveSettingsSection("sheets")).toBe("integrations");
  });

  test("a missing or unknown section falls back to General", () => {
    expect(resolveSettingsSection(null)).toBe("general");
    expect(resolveSettingsSection(undefined)).toBe("general");
    expect(resolveSettingsSection("")).toBe("general");
    expect(resolveSettingsSection("not-a-section")).toBe("general");
  });
});
