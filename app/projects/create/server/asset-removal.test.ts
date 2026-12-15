import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
const id = "11111111-1111-4111-8111-111111111111";
const owner = "22222222-2222-4222-8222-222222222222";
const key = "project_" + id + "_agenda.pdf";
const cover = "project_" + id + "_cover_123.jpeg";
const origin = "https://fixture.invalid";
const url = (name: string, bucket = "project-documents") =>
  origin + "/storage/v1/object/public/" + bucket + "/" + name;
const doc = { name: "Agenda", url: url(key), size: 10 };
const picture = url(cover, "project-images");
const actions: string[] = [];
let actor = owner;
let role: "staff" | "admin" = "admin";
let status = "active";
let mode = "normal";
let documents = [doc];
let storedPicture: string | null = picture;
let management = false;
let mfa = false;
const sdk = createClient(origin, "fake-public-test-project", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: Object.assign(
      async (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => {
        const path = new URL(String(input));
        if (path.origin !== origin) throw new Error("No network");
        if (path.pathname === "/rest/v1/organization_members") {
          expect(path.searchParams.get("organization_id")).toBe("eq.org");
          expect(path.searchParams.get("user_id")).toBe("eq." + actor);
          return Response.json([{ role, status }]);
        }
        if (path.pathname.startsWith("/storage/v1/object/")) {
          const bucket = path.pathname.split("/").at(-1);
          const { prefixes } = JSON.parse(String(init?.body));
          actions.push("delete:" + bucket + ":" + prefixes.join(","));
          if (mode === "shared")
            return Response.json(
              { message: "shared", statusCode: "403" },
              { status: 403 },
            );
          if (mode === "empty") return Response.json([]);
          return Response.json([{ name: prefixes[0] }]);
        }
        if (path.pathname !== "/rest/v1/projects")
          throw new Error("Unexpected relation");
        expect(path.searchParams.get("id")).toBe("eq." + id);
        if (init?.method === "PATCH") {
          const body = JSON.parse(String(init.body));
          actions.push("unlink");
          if ("documents" in body)
            expect(path.searchParams.get("documents")).toBe(
              "eq." + JSON.stringify(documents),
            );
          else
            expect(path.searchParams.get("cover_image_url")).toBe(
              "eq." + picture,
            );
          if (mode === "conflict") return Response.json([]);
          if (mode !== "ignored") {
            if ("documents" in body) documents = body.documents;
            else storedPicture = body.cover_image_url;
          }
          if (mode === "lost")
            return Response.json({ code: "42501" }, { status: 403 });
          return Response.json([
            { id, documents, cover_image_url: storedPicture },
          ]);
        }
        actions.push("read");
        return Response.json({
          id,
          creator_id: owner,
          organization_id: "org",
          can_be_managed_by_staff: management,
          documents,
          cover_image_url: storedPicture,
        });
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("@/lib/supabase/server", () => ({ createClient: async () => sdk }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    expect(options).toEqual({ sensitive: true, checkMfa: true });
    return { user: mfa ? null : { id: actor }, requiresMfa: mfa };
  },
}));
const { removeProjectAsset, linkProjectUploadedAssets } =
  await import("./assets");
beforeEach(() => {
  actor = owner;
  role = "admin";
  status = "active";
  mode = "normal";
  documents = [doc];
  storedPicture = picture;
  management = false;
  mfa = false;
  actions.length = 0;
});
test("an owner must detach the exact cover or document before a narrowly scoped storage deletion", async () => {
  expect(await removeProjectAsset(id, "document", doc.url)).toEqual({
    success: true,
    removedFromStorage: true,
  });
  expect(await removeProjectAsset(id, "cover", picture)).toEqual({
    success: true,
    removedFromStorage: true,
  });
  expect(actions).toEqual([
    "read",
    "unlink",
    "delete:project-documents:" + key,
    "read",
    "unlink",
    "delete:project-images:" + cover,
  ]);
  expect(documents).toEqual([]);
  expect(storedPicture).toBeNull();
});
test("a stale, ignored, or uncertain unlink never authorizes object removal", async () => {
  for (const failure of ["conflict", "ignored", "lost"]) {
    mode = failure;
    documents = [doc];
    expect(await removeProjectAsset(id, "document", doc.url)).toHaveProperty(
      "error",
    );
  }
  expect(await removeProjectAsset(id, "document", doc.url)).toHaveProperty(
    "error",
  );
  expect(actions.some((action) => action.startsWith("delete"))).toBe(false);
});
test("a shared or unknown storage result is a confirmed unlink, never a removal receipt", async () => {
  for (const failure of ["shared", "empty"]) {
    mode = failure;
    documents = [doc];
    expect(await removeProjectAsset(id, "document", doc.url)).toEqual({
      success: true,
      removedFromStorage: false,
    });
    expect(documents).toEqual([]);
  }
});
test("a URL on another origin, project, bucket or nested path cannot nominate a storage deletion", async () => {
  for (const other of [
    doc.url.replace(origin, "https://foreign.invalid"),
    url(key.replace(id, owner)),
    url(key, "project-images"),
    url("other/" + key),
    url("%2f" + key),
    doc.url + "?download=1",
  ]) {
    documents = [{ ...doc, url: other }];
    expect(await removeProjectAsset(id, "document", other)).toEqual({
      success: true,
      removedFromStorage: false,
    });
  }
  expect(actions.some((action) => action.startsWith("delete"))).toBe(false);
});
test("an inactive admin, a staff member without management and a pending verification cannot write", async () => {
  actor = "other";
  status = "inactive";
  expect(await removeProjectAsset(id, "cover", picture)).toHaveProperty(
    "error",
  );
  expect(
    await linkProjectUploadedAssets(id, { coverImageUrl: picture }),
  ).toHaveProperty("error");
  role = "staff";
  status = "active";
  expect(await removeProjectAsset(id, "cover", picture)).toHaveProperty(
    "error",
  );
  mfa = true;
  expect(await removeProjectAsset(id, "cover", picture)).toHaveProperty(
    "error",
  );
  expect(actions).toEqual(["read", "read", "read"]);
  mfa = false;
  management = true;
  expect(await removeProjectAsset(id, "cover", picture)).toHaveProperty(
    "success",
    true,
  );
});
test("a stale replacement, unscoped link, or combined size violation never reaches storage", async () => {
  const existing = { ...doc, type: "application/pdf", originalName: "Agenda" };
  expect(
    await linkProjectUploadedAssets(id, {
      coverImageUrl: picture.replace("123", "321"),
      expectedCoverImageUrl: null,
    }),
  ).toHaveProperty("error");
  expect(
    await linkProjectUploadedAssets(id, {
      coverImageUrl: picture.replace(origin, "https://foreign.invalid"),
    }),
  ).toHaveProperty("error");
  expect(
    await linkProjectUploadedAssets(id, {
      documents: [{ ...existing, url: url(key.replace(id, owner)) }],
    }),
  ).toHaveProperty("error");
  expect(
    await linkProjectUploadedAssets(id, {
      documents: [
        {
          ...existing,
          url: url(key.replace("agenda", "other")),
          size: 10485760,
        },
      ],
    }),
  ).toHaveProperty("error");
  expect(actions).toEqual(["read", "read", "read", "read"]);
});
