import { describe, expect, test } from "bun:test";

import { signupContinuationDescription } from "./signup-continuation";

/**
 * A student arriving from a CSF class invitation was told they were finishing
 * a "project signup" they had never started, because any redirect at all
 * produced that sentence.
 */
describe("signupContinuationDescription", () => {
  test("keeps the project wording only for an actual project", () => {
    expect(signupContinuationDescription("/projects/abc-123")).toBe(
      "Sign up to continue with your project signup",
    );
    expect(
      signupContinuationDescription("/projects/abc-123/?slot=2#join", "es"),
    ).toBe("Crea una cuenta para continuar con tu inscripción en el proyecto.");
  });

  test.each([
    ["en", "Sign up to create a project"],
    ["es", "Regístrate para crear un proyecto."],
    ["zh", "注册后即可创建项目。"],
  ] as const)("describes project creation in %s", (locale, expected) => {
    for (const path of [
      "/projects/create",
      "/projects/create/?org=demo#details",
    ]) {
      expect(signupContinuationDescription(path, locale)).toBe(expected);
    }
  });

  test("the project list, drafts and management pages do not imply a signup", () => {
    for (const path of [
      "/projects/",
      "/projects/drafts?tab=all",
      "/projects/abc-123/edit",
    ]) {
      expect(signupContinuationDescription(path)).toBe(
        "Sign up to continue where you left off",
      );
    }
  });

  test("does not claim a project signup for a CSF class invitation", () => {
    const copy = signupContinuationDescription(
      "/organization/dvhs-csf/plugins/dvhs-csf/connect/S26-2028",
    );
    expect(copy).not.toContain("project");
    expect(copy).toBe("Sign up to continue where you left off");
  });

  test("falls back to the plain account wording with no redirect", () => {
    for (const value of [undefined, null, "", "   "]) {
      expect(signupContinuationDescription(value)).toBe(
        "Enter your details below to create your account",
      );
    }
  });

  test("a lookalike path is not treated as a project", () => {
    // "/projectsomething" is not "/projects/<id>".
    expect(signupContinuationDescription("/projectsomething")).toBe(
      "Sign up to continue where you left off",
    );
  });
});
