import { describe, expect, mock, test } from "bun:test";

let sanitizeCalls = 0;
let challengePending = false;

mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ revalidatePath: () => undefined }));
mock.module("@/lib/security/html.server", () => ({
  sanitizeRichTextHtml: (value: string) => {
    sanitizeCalls += 1;
    return value;
  },
}));
mock.module("@/lib/projects/waiver-validation", () => ({
  getWaiverPdfRequirementError: () => null,
  getWaiverConfigurationError: () => null,
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: {
          user: challengePending
            ? {
                id: "fixture",
                factors: [
                  { id: "totp", factor_type: "totp", status: "verified" },
                ],
              }
            : null,
        },
        error: challengePending ? null : new Error("no session"),
      }),
      mfa: {
        getAuthenticatorAssuranceLevel: async () => ({
          data: { currentLevel: "aal1", nextLevel: "aal1" },
          error: null,
        }),
        listFactors: async () => ({
          data: {
            all: [{ id: "totp", factor_type: "totp", status: "verified" }],
          },
          error: null,
        }),
      },
    },
  }),
}));

const {
  autoSaveDraft,
  deleteDraft,
  publishDraft,
  updateDraft,
  createProject,
  saveProjectAsDraft,
  saveProjectAsNewDraft,
} = await import("@/app/projects/create/server/drafts");

describe("draft writers authenticate before inspecting input", () => {
  test("autosave does not sanitize unauthenticated draft data", async () => {
    const callsBefore = sanitizeCalls;
    const result = await autoSaveDraft({
      basicInfo: {
        title: "Untrusted",
        description: "<p>untrusted</p>",
        location: "Somewhere",
        organizationId: null,
        projectTimezone: "UTC",
      },
    });

    expect(result).toEqual({
      error: "You must be logged in to autosave a draft",
      autosaved: false,
    });
    expect(sanitizeCalls).toBe(callsBefore);
  });

  test("form draft writers do not read or parse unauthenticated form data", async () => {
    let formReads = 0;
    const untrustedForm = {
      get: () => {
        formReads += 1;
        throw new Error("form data must not be read");
      },
    } as unknown as FormData;

    expect(await saveProjectAsDraft(untrustedForm)).toEqual({
      error: "You must be logged in to save a draft",
    });
    expect(await saveProjectAsNewDraft(untrustedForm)).toEqual({
      error: "You must be logged in to save a draft",
    });
    expect(await createProject(untrustedForm)).toEqual({
      error: "You must be logged in to create a project",
    });
    expect(formReads).toBe(0);
  });
});

test("a new factor blocks every draft and publication entry before data or files are read", async () => {
  const { createBasicProject, publishWaiverStagedProject } =
    await import("./create");
  const before = sanitizeCalls;
  let formReads = 0;
  const form = {
    get: () => {
      formReads++;
      return null;
    },
  } as unknown as FormData;
  const id = "10000000-0000-4000-8000-000000000019";
  challengePending = true;
  try {
    for (const result of [
      await createProject(form),
      await createBasicProject({}),
      await autoSaveDraft({}),
      await saveProjectAsDraft(form),
      await saveProjectAsNewDraft(form),
      await updateDraft(id, {}),
      await deleteDraft(id),
      await publishDraft(id),
      await publishWaiverStagedProject(id),
    ])
      expect("error" in result ? result.error : undefined).toMatch(
        /must be logged in/,
      );
    expect(formReads).toBe(0);
    expect(sanitizeCalls).toBe(before);
  } finally {
    challengePending = false;
  }
});
