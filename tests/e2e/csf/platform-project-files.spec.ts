import sharp from "sharp";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture, namedAdminId } from "./feed-fixtures";
import { createClient } from "@supabase/supabase-js";
import { PDFDocument } from "pdf-lib";
import {
  storeProjectFile,
  projectAssetKey,
} from "../../../lib/projects/asset-upload";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { loginAs, localActors, localTestPassword } from "./helpers";

function fileProject(id: string, ownerId: string) {
  return {
    id,
    creator_id: ownerId,
    title: "Synthetic file test " + id,
    location: "Fictional local venue",
    description: "Synthetic project media fixture.",
    event_type: "oneTime",
    verification_method: "manual",
    project_timezone: "America/Los_Angeles",
    schedule: {
      oneTime: {
        date: "2090-06-15",
        startTime: "09:00",
        endTime: "10:00",
        volunteers: 8,
      },
    },
    require_login: true,
    status: "upcoming",
    visibility: "unlisted",
    workflow_status: "published",
  };
}

test("editing files reuses an upload and removes only unreferenced objects", async ({
  page,
}) => {
  const fixture = await loadCsfFeedFixture();
  const { admin } = fixture;
  const ownerId = await namedAdminId(fixture);
  const id = randomUUID();
  const copy = randomUUID();
  const project = fileProject(id, ownerId);
  const storage = admin.storage.from("project-documents");
  const images = admin.storage.from("project-images");
  const keys = async (bucket = storage) => {
    const { data, error } = await bucket.list("", {
      search: "project_" + id + "_",
    });
    expect(error).toBeNull();
    return (data ?? [])
      .map((item) => item.name)
      .filter((key) => key.startsWith("project_" + id + "_"));
  };
  const documents = async (projectId: string) => {
    const { data, error } = await admin
      .from("projects")
      .select("documents")
      .eq("id", projectId)
      .single();
    expect(error).toBeNull();
    return (data?.documents ?? []) as { url: string; name: string }[];
  };
  const created = await admin.from("projects").insert(project);
  expect(created.error).toBeNull();
  try {
    await loginAs(page, "admin", "/projects/" + id + "/edit");
    const cover = page.locator(
      'input[type=file][accept*="image/webp"]:not([multiple])',
    );
    const png = await sharp({
      create: { width: 12, height: 8, channels: 3, background: "green" },
    })
      .png()
      .toBuffer();
    await cover.setInputFiles({
      name: "Image.png",
      mimeType: "image/png",
      buffer: png,
    });
    const removeCover = page.getByRole("button", {
      name: "Remove cover image",
      exact: true,
    });
    await expect(removeCover).toBeVisible();
    expect(await keys(images)).toHaveLength(1);
    await removeCover.click();
    await expect(removeCover).toHaveCount(0);
    await expect.poll(() => keys(images)).toHaveLength(0);
    let uploads = 0;
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        new URL(request.url()).pathname.startsWith(
          "/storage/v1/object/project-documents/project_" + id + "_",
        )
      )
        uploads++;
    });
    const picker = page.locator(
      'input[type=file][multiple][accept*="text/plain"]',
    );
    await expect(picker).toHaveCount(1);
    const file = (name: string) => ({
      name,
      mimeType: "text/plain",
      buffer: Buffer.from("Synthetic agenda " + name),
    });
    const remove = (name: string) =>
      page.getByRole("button", {
        name: "Remove " + name + " from project",
        exact: true,
      });
    await picker.setInputFiles(file("Guide.txt"));
    await expect(remove("Guide.txt")).toBeVisible();
    const linked = await documents(id);
    expect(linked).toHaveLength(1);
    expect(await keys()).toHaveLength(1);
    const cloned = await admin.from("projects").insert({
      ...project,
      id: copy,
      title: "Copy " + id,
      documents: linked,
    });
    expect(cloned.error).toBeNull();

    await picker.setInputFiles([file("Guide.txt"), file("Agenda.txt")]);
    await expect(remove("Agenda.txt")).toBeVisible();
    expect(await documents(id)).toHaveLength(2);
    expect(await keys()).toHaveLength(2);
    expect(uploads).toBe(2);
    await remove("Agenda.txt").click();
    await expect(remove("Agenda.txt")).toHaveCount(0);
    await expect.poll(keys).toHaveLength(1);
    await remove("Guide.txt").click();
    await expect(remove("Guide.txt")).toHaveCount(0);
    await expect(
      page.getByText(/file may still be available at its original link/i),
    ).toBeVisible();
    expect(await documents(id)).toEqual([]);
    expect(await documents(copy)).toEqual(linked);
    const remaining = await keys();
    expect(remaining).toHaveLength(1);
    const download = await storage.download(remaining[0]);
    expect(download.error).toBeNull();
    expect(await download.data?.text()).toBe("Synthetic agenda Guide.txt");
  } finally {
    if (!page.isClosed()) await page.goto("about:blank").catch(() => {});
    const deleted = await admin
      .from("projects")
      .delete()
      .in("id", [id, copy])
      .eq("creator_id", ownerId);
    expect(deleted.error).toBeNull();
    for (const bucket of [storage, images]) {
      const objects = await keys(bucket);
      if (objects.length)
        expect((await bucket.remove(objects)).error).toBeNull();
      expect(await keys(bucket)).toEqual([]);
    }
  }
});

test("an organization admin can attach a creator's identical upload without listing their files", async ({
  page,
}) => {
  const { admin, organizationId } = await loadCsfFeedFixture();
  const { url, anonKey } = getCsfIsolatedSupabaseEnv();
  const browser = () =>
    createClient(url, anonKey, {
      auth: {
        autoRefreshToken: false,
        detectSessionInUrl: false,
        persistSession: false,
      },
    });
  const creator = browser(),
    manager = browser();
  const password = localTestPassword();
  const [a, b] = await Promise.all([
    creator.auth.signInWithPassword({
      email: localActors.member.email,
      password,
    }),
    manager.auth.signInWithPassword({
      email: localActors.admin.email,
      password,
    }),
  ]);
  if (!a.data.user || !b.data.user)
    throw new Error("Could not sign in both synthetic managers.");
  expect(a.data.user.id).not.toBe(b.data.user.id);
  const id = randomUUID();
  const bucket = "project-documents";
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();
  const file = new File([new Uint8Array(bytes)], "Agenda.pdf", {
    type: "application/pdf",
  });
  const key = await projectAssetKey(id, bucket, file);
  const { error } = await admin.from("projects").insert({
    ...fileProject(id, a.data.user.id),
    organization_id: organizationId,
  });
  expect(error).toBeNull();
  try {
    // Simulate the creator losing the link request after a successful upload.
    const expected = await storeProjectFile(creator, id, bucket, file);
    const storage = manager.storage.from(bucket);
    const listing = await storage.list("", { search: key });
    expect(listing.error).toBeNull();
    expect(listing.data).toEqual([]);
    // The bucket is public. Resolving a known key is distinct from listing.
    const known = await storage.info(key);
    expect(known.error).toBeNull();
    expect(known.data?.name).toBe(key);
    await loginAs(page, "admin", "/projects/" + id + "/edit");
    await page
      .locator('input[type=file][multiple][accept*="text/plain"]')
      .setInputFiles({
        name: file.name,
        mimeType: file.type,
        buffer: Buffer.from(bytes),
      });
    await expect(
      page.getByRole("button", {
        name: "Remove Agenda.pdf from project",
        exact: true,
      }),
    ).toBeVisible();
    const { data: stored, error: readError } = await admin
      .from("projects")
      .select("documents")
      .eq("id", id)
      .single();
    expect(readError).toBeNull();
    expect(stored?.documents).toEqual([
      expect.objectContaining({
        url: expected,
        name: file.name,
        size: file.size,
      }),
    ]);
    const objects = await admin.storage
      .from(bucket)
      .list("", { search: "project_" + id + "_" });
    expect(objects.error).toBeNull();
    expect(objects.data?.map((item) => item.name)).toEqual([key]);
  } finally {
    if (!page.isClosed()) await page.goto("about:blank").catch(() => {});
    await Promise.all(
      [creator, manager].map((client) =>
        client.auth.signOut({ scope: "local" }),
      ),
    );
    const deleted = await admin
      .from("projects")
      .delete()
      .eq("id", id)
      .eq("creator_id", a.data.user.id);
    expect(deleted.error).toBeNull();
    expect((await admin.storage.from(bucket).remove([key])).error).toBeNull();
  }
});
