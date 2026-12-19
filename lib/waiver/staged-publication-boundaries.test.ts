import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const creation = read("app/projects/create/server/create-for-user.ts");
const publication = read("app/projects/create/server/create.ts");
const drafts = read("app/projects/create/server/drafts.ts");
const draftPublication = read(
  "app/projects/create/server/draft-publication.ts",
);
const barrel = read("app/projects/create/actions.ts");
const creator = read("app/projects/create/ProjectCreator.tsx");
const migration = read(
  "supabase/migrations/20260815120000_waiver_signup_and_publication_integrity.sql",
);

describe("staged waiver project creation", () => {
  test("a waiver project is inserted unpublished, whatever the client claims", () => {
    expect(creation).toMatch(
      /const stagesWaiverPublication = !isDraft && !!projectData\.waiverRequired;/u,
    );
    expect(creation).toMatch(
      /workflow_status:\s*\n?\s*isDraft \|\| stagesWaiverPublication \? "draft" : "published"/u,
    );
  });

  test("the client marker is never treated as the uploaded document", () => {
    const insertBlock = creation.slice(
      creation.indexOf("const baseProjectPayload = {"),
      creation.indexOf("const projectInsertPayloads = ["),
    );
    expect(insertBlock).not.toContain("waiverPdfFile");
    expect(insertBlock).not.toContain("waiver_pdf_storage_path");
    expect(insertBlock).not.toContain("waiver_pdf_url");
  });

  test("non-waiver creation still publishes immediately", () => {
    expect(creation).toMatch(/requiresWaiverPublication\?: boolean;/u);
    expect(creation).toMatch(
      /\.\.\.\(stagesWaiverPublication \? \{ requiresWaiverPublication: true \} : \{\}\)/u,
    );
    expect(drafts).toMatch(
      /requiresWaiverPublication: basicResult\.requiresWaiverPublication \?\? false/u,
    );
  });
});

describe("staged waiver project publication", () => {
  test("publication is a server action that proves the actor from the session", () => {
    const action = publication.slice(
      publication.indexOf("export async function publishWaiverStagedProject"),
    );
    expect(action).toMatch(/\{\s*"use server";/u);
    expect(action).toMatch(/await verifiedActionUser\(\)/u);
    expect(action).toMatch(/"publish_waiver_staged_project"/u);
    expect(action).toMatch(/p_actor_id: user\.id/u);
    expect(barrel).toContain("publishWaiverStagedProject");
  });

  test("a repeated finalize converges instead of reporting a new project", () => {
    const action = publication.slice(
      publication.indexOf("export async function publishWaiverStagedProject"),
    );
    expect(action).toMatch(/result\.outcome === "already_published"/u);
    expect(action).toMatch(/alreadyPublished: true/u);
  });

  test("no refusal reason leaks raw provider text", () => {
    const action = publication.slice(
      publication.indexOf("export async function publishWaiverStagedProject"),
    );
    expect(action).not.toMatch(/error\.message|error\.details|error\.hint/u);
    expect(action).toMatch(/WAIVER_PUBLICATION_MESSAGES\[result\.outcome\]/u);
  });

  test("every database refusal outcome has a mapped message", () => {
    const outcomes = [
      "project_not_found",
      "forbidden",
      "not_waiver_project",
      "invalid_state",
      "missing_waiver_source",
      "missing_storage_object",
      "missing_waiver_definition",
      "definition_source_mismatch",
      "definition_missing_signature_field",
      "no_signing_mode",
      "invalid_input",
    ];

    for (const outcome of outcomes) {
      // The refusal is produced either directly by the publication RPC or by
      // the shared proof helper it returns verbatim.
      expect(
        migration.includes(`outcome := '${outcome}'`) ||
          migration.includes(`RETURN '${outcome}'`),
      ).toBe(true);
      expect(publication).toContain(`${outcome}:`);
    }
  });
});

describe("creation client retry state", () => {
  test("a failed publication is reported as unpublished, not as success", () => {
    const submit = creator.slice(
      creator.indexOf("const handleSubmit = async () => {"),
      creator.indexOf("const handleSaveDraft = async () => {"),
    );

    const failureIndex = submit.indexOf("if (publicationError) {");
    expect(failureIndex).toBeGreaterThan(0);
    const successIndex = submit.indexOf("Project Created Successfully!");
    expect(successIndex).toBeGreaterThan(failureIndex);

    const failureBlock = submit.slice(failureIndex, failureIndex + 600);
    expect(failureBlock).toMatch(/toast\.error\(publicationError/u);
    expect(failureBlock).toMatch(/not published yet/u);
    expect(failureBlock).toMatch(/return;/u);
  });

  test("the attempt is durable, so a reload cannot strand or duplicate the row", () => {
    // The in-memory ref this replaced did not survive a reload, which left an
    // invisible draft behind and made every retry insert another project. The
    // reload and retry semantics themselves are covered behaviorally in
    // lib/projects/staged-waiver-attempt.test.ts.
    expect(creator).not.toMatch(/stagedProjectIdRef/u);
    expect(creator).toMatch(/readStagedWaiverAttempt\(storage\)/u);
    expect(creator).toMatch(
      /formData\.append\("creationIdempotencyKey", attempt\.idempotencyKey\)/u,
    );
    expect(creator).toMatch(/clearStagedWaiverAttempt\(storage\)/u);
    expect(creation).toMatch(
      /creation_idempotency_key: creationIdempotencyKey/u,
    );
  });

  test("a retry does not re-upload files or the waiver document", () => {
    expect(creator).toMatch(/if \(!attempt\.uploadedFiles\) \{/u);
    expect(creator).toMatch(
      /if \(state\.waiverPdfFile && !attempt\.waiverAttached\) \{/u,
    );
  });

  test("the client asks the server to publish rather than assuming it", () => {
    expect(creator).toMatch(/await publishWaiverStagedProject\(projectId\)/u);
    expect(creator).toMatch(/await completeWaiverPublication\(/u);
  });
});

describe("publication database contract", () => {
  test("the storage proof and publication stay service-role only", () => {
    for (const signature of [
      "public.publish_waiver_staged_project(uuid, uuid)",
      "private.waiver_source_object_exists(text, text)",
      "private.insert_project_signup_locked(\n  uuid, text, uuid, uuid, text, text, jsonb, jsonb, jsonb\n)",
    ]) {
      expect(migration).toContain(`REVOKE ALL ON FUNCTION ${signature}`);
    }
    expect(migration).not.toMatch(
      /GRANT EXECUTE ON FUNCTION private\.[a-z_]+\([^)]*\)\s*\n?\s*TO[^;]*authenticated/u,
    );
  });

  test("a missing storage catalog raises instead of proving existence", () => {
    expect(migration).toMatch(
      /IF to_regclass\('storage\.objects'\) IS NULL THEN\s+RAISE EXCEPTION/u,
    );
  });

  test("an e-signature project cannot publish without a matching definition", () => {
    expect(migration).toMatch(
      /IF v_esignature_enabled AND p_project\.waiver_definition_id IS NULL THEN/u,
    );
    expect(migration).toMatch(
      /v_definition\.pdf_storage_path IS DISTINCT FROM\s+p_project\.waiver_pdf_storage_path/u,
    );
    expect(migration).toMatch(
      /field->>'field_type' IN \('signature', 'initial'\)/u,
    );
  });

  test("an unpublished project is not signable and consumes no capacity", () => {
    expect(migration).toMatch(
      /IF COALESCE\(v_project\.workflow_status, 'published'\) <> 'published' THEN\s+outcome := 'project_unpublished';/u,
    );
  });
});

describe("draft publication cannot strand a staged waiver project", () => {
  test("publishing a stored draft refuses waiver projects before creating a row", () => {
    const action = drafts.slice(
      drafts.indexOf("export async function publishDraft"),
    );
    expect(action).toMatch(
      /publishSavedDraft\(supabase, user, draftId, version\)/u,
    );
    const publish = draftPublication;

    const guardIndex = publish.indexOf("projectData?.waiverRequired");
    const createIndex = publish.indexOf("createProjectForUser(");
    expect(guardIndex).toBeGreaterThan(0);
    expect(createIndex).toBeGreaterThan(guardIndex);
    expect(publish).toMatch(/must be published from the create flow/u);
  });
});
