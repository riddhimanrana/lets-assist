import { describe, expect, test } from "bun:test";
import {
  checkEditorDraft,
  draftChanged,
  removeDraftVersion,
  validDraftVersion,
} from "./draft-version";

const owner = "7b34238b-7701-4d54-8895-1d938fc8dbca";
const id = "4999564b-283a-4574-b16f-acc59ae78874";
const version = "2030-12-02T00:00:00.100123+00:00";
const later = "2030-12-02T00:00:00.100124+00:00";

function request() {
  const form = new FormData();
  form.set("sourceDraftId", id);
  form.set("sourceDraftVersion", version);
  form.set("creationIdempotencyKey", id);
  return form;
}

function fixture({
  saved = version,
  prior,
  failed,
  actor = owner,
}: {
  saved?: string | null;
  prior?: string;
  failed?: string;
  actor?: string;
} = {}) {
  const calls: string[] = [];
  const db = {
    from(table: string) {
      calls.push(table);
      const filters: Record<string, unknown> = {};
      let deleting = false;
      const query = {
        eq(column: string, value: unknown) {
          filters[column] = value;
          return query;
        },
        select() {
          return query;
        },
        delete() {
          deleting = true;
          return query;
        },
        maybeSingle() {
          const projects = table === "projects";
          expect(filters).toEqual(
            projects
              ? { creator_id: actor, creation_idempotency_key: id }
              : {
                  user_id: actor,
                  id,
                  ...(deleting ? { updated_at: version } : {}),
                },
          );
          if (failed === table)
            return { data: null, error: new Error("private provider detail") };
          if (actor !== owner) return { data: null, error: null };
          if (projects)
            return {
              data: prior ? { id: "project", workflow_status: prior } : null,
              error: null,
            };
          if (deleting)
            return { data: saved === version ? { id } : null, error: null };
          return { data: saved ? { updated_at: saved } : null, error: null };
        },
      };
      return query;
    },
  } as unknown as Parameters<typeof checkEditorDraft>[0];
  return { db, calls };
}

describe("reviewed draft writes", () => {
  test("a fresh project needs no lookup and a reviewed version needs exactly one", async () => {
    const { db, calls } = fixture();
    expect(await checkEditorDraft(db, owner, new FormData())).toBeNull();
    expect(calls).toEqual([]);
    expect(await checkEditorDraft(db, owner, request())).toBeNull();
    expect(calls).toEqual(["project_drafts"]);
  });
  for (const [key, value] of [
    ["sourceDraftId", "not an id"],
    ["sourceDraftVersion", ""],
    ["sourceDraftVersion", "2030-12-02"],
    ["creationIdempotencyKey", owner],
    ["creationIdempotencyKey", ""],
  ])
    test(`rejects a mismatched or malformed ${key} (${value}) before access`, async () => {
      const { db, calls } = fixture();
      const input = request();
      input.set(key, value);
      expect(await checkEditorDraft(db, owner, input)).toEqual(draftChanged);
      expect(calls).toEqual([]);
    });
  test("keeps exact microseconds when guarding publish and delete", async () => {
    expect(validDraftVersion(later)).toBe(true);
    expect(new Date(later).getTime()).toBe(new Date(version).getTime());
    const { db } = fixture({ saved: later });
    expect(await checkEditorDraft(db, owner, request())).toEqual(draftChanged);
    expect(await removeDraftVersion(db, owner, id, version)).toEqual(
      draftChanged,
    );
  });
  test("an unreadable draft never authorizes a write or exposes provider details", async () => {
    const { db, calls } = fixture({ failed: "project_drafts" });
    expect(await checkEditorDraft(db, owner, request())).toEqual({
      error: "Could not check the latest draft. Please try again.",
    });
    expect(calls).toEqual(["project_drafts"]);
    expect(await removeDraftVersion(db, owner, id, version)).toEqual({
      error: "The draft could not be removed. Please try again.",
    });
  });
  test("the actor must own the draft and the prior publication", async () => {
    const { db } = fixture({ actor: "other", prior: "published" });
    expect(await checkEditorDraft(db, "other", request())).toEqual(
      draftChanged,
    );
  });
  for (const saved of [null, later])
    test(`a published attempt can be recovered with source ${saved} without retrying the insert`, async () => {
      const { db } = fixture({ saved, prior: "published" });
      expect(await checkEditorDraft(db, owner, request())).toMatchObject({
        success: true,
        id: "project",
        alreadyPublished: true,
      });
    });
  test("a missing source cannot be revived by an unpublished or unavailable attempt", async () => {
    for (const prior of [undefined, "draft", "archived"]) {
      const { db } = fixture({ saved: null, prior });
      expect(await checkEditorDraft(db, owner, request())).toEqual(
        draftChanged,
      );
    }
    const { db } = fixture({
      saved: null,
      prior: "published",
      failed: "projects",
    });
    expect(await checkEditorDraft(db, owner, request())).toEqual(draftChanged);
  });
  test("removal accepts a repeat only when the reviewed version is already gone", async () => {
    for (const saved of [null, version]) {
      const { db } = fixture({ saved });
      expect(await removeDraftVersion(db, owner, id, version)).toEqual({
        success: true,
      });
    }
  });
});
