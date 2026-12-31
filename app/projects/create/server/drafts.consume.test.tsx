import { beforeEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const invalidate = mock((_path: string) => {});
let owner = "editor";
const removed: [string, string][] = [];
mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ revalidatePath: invalidate }));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: "editor" } }, error: null }),
    },
    from(table: string) {
      expect(table).toBe("project_drafts");
      return {
        select: () => ({
          eq: (column: string, id: string) => ({
            single: async () => {
              expect([column, id]).toEqual(["id", "active-draft"]);
              return { data: { id, user_id: owner }, error: null };
            },
          }),
        }),
        delete: () => ({
          eq(column: string, value: string) {
            removed.push([column, value]);
            return this;
          },
          error: null,
        }),
      };
    },
  }),
}));
const { deleteDraft } = await import("./drafts");
const { useCreationSession } = await import("../use-creation-session");

function openEditor() {
  let session!: ReturnType<typeof useCreationSession>["draftSession"];
  function Editor() {
    session = useCreationSession("creation", "active-draft").draftSession;
    return null;
  }
  renderToStaticMarkup(<Editor />);
  return session;
}

beforeEach(() => {
  owner = "editor";
  removed.length = 0;
  invalidate.mockClear();
});

test("publication removes its draft once without rendering the consumed draft URL again", async () => {
  const session = openEditor();
  await session.beginPublication();
  await session.consume();
  await session.consume();
  expect(session.id).toBeUndefined();
  expect(removed).toEqual([
    ["id", "active-draft"],
    ["user_id", "editor"],
  ]);
  expect(invalidate).not.toHaveBeenCalled();
});

test("ordinary draft deletion still refreshes both draft lists", async () => {
  expect(await deleteDraft("active-draft")).toEqual({ success: true });
  expect(invalidate.mock.calls).toEqual([
    ["/projects/drafts"],
    ["/projects/create"],
  ]);
});

test("publication cannot remove another editor's draft", async () => {
  owner = "different-editor";
  const session = openEditor();
  await session.beginPublication();
  expect((await session.consume()).error).toBeDefined();
  expect(session.id).toBe("active-draft");
  expect(removed).toEqual([]);
  expect(invalidate).not.toHaveBeenCalled();
});
