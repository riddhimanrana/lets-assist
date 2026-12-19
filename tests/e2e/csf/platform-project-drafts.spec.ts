import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  loadCsfFeedFixture,
  namedAdminId,
  type CsfFeedFixture,
} from "./feed-fixtures";
import {
  loginAs,
  localActors,
  watchBrowserFailures,
  expectNoBrowserFailures,
} from "./helpers";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
let fixture: CsfFeedFixture;
let ownerId: string;
let prefix: string;
let originalId: string;

function draftId(page: Page) {
  return new URL(page.url()).searchParams.get("draft");
}

async function waitForCreationSession(page: Page) {
  const sessionId = () => new URL(page.url()).searchParams.get("creation");
  // The form is server-rendered before the client binds its creation session.
  await expect.poll(sessionId).toMatch(uuid);
  return sessionId();
}

async function readDraft(id: string) {
  const { data, error } = await fixture.admin
    .from("project_drafts")
    .select("id,title,draft_data,updated_at")
    .eq("id", id)
    .eq("user_id", ownerId)
    .single();
  if (error || !data)
    throw new Error("Could not read the owned fictional draft.");
  return data;
}

test.beforeAll(async () => {
  fixture = await loadCsfFeedFixture();
  ownerId = await namedAdminId(fixture);
});

test.beforeEach(async () => {
  prefix = `E2E project draft ${randomUUID()}`;
  originalId = randomUUID();
  const title = `${prefix} original`;
  const { error } = await fixture.admin.from("project_drafts").insert({
    id: originalId,
    user_id: ownerId,
    title,
    draft_data: {
      step: 1,
      basicInfo: {
        title,
        organizationId: fixture.organizationId,
        description: "Fictional draft for editor isolation checks.",
        location: "Local fixture venue",
        projectTimezone: "America/Los_Angeles",
      },
    },
  });
  if (error) throw new Error("Could not seed the owned fictional draft.");
});

test.afterEach(async ({ page }) => {
  // Close the editor before cleanup so a pending autosave cannot recreate a row.
  await page.close();
  const { data, error } = await fixture.admin
    .from("project_drafts")
    .select("id")
    .eq("user_id", ownerId)
    .like("title", `${prefix}%`)
    .limit(20);
  if (error || !data)
    throw new Error("Could not list owned draft fixtures for cleanup.");
  if (data.length === 20)
    throw new Error("Draft fixture cleanup bound exceeded.");
  if (data.length === 0) return;
  const { error: deleteError } = await fixture.admin
    .from("project_drafts")
    .delete()
    .eq("user_id", ownerId)
    .in(
      "id",
      data.map((row) => row.id),
    );
  if (deleteError) throw new Error("Could not remove owned draft fixtures.");
});

test("new personal creation leaves the latest organization draft untouched through autosave and reload", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await loginAs(page, "admin");
  await page.goto("/projects/create", { waitUntil: "domcontentloaded" });
  await expect(page.getByTestId("e2e-project-mock")).toHaveCount(0);
  const title = page.getByLabel("Project title", { exact: true });
  await expect(title).toHaveValue("");
  await expect(
    page.getByRole("combobox").filter({ hasText: "Personal project" }),
  ).toBeVisible();
  const creation = await waitForCreationSession(page);
  expect(draftId(page)).toBeNull();

  const newTitle = `${prefix} personal`;
  await title.fill(newTitle);
  await expect.poll(() => draftId(page), { timeout: 15_000 }).toMatch(uuid);
  const savedId = draftId(page)!;
  expect(savedId).toBe(creation);
  expect(savedId).not.toBe(originalId);
  expect((await readDraft(originalId)).draft_data.basicInfo).toMatchObject({
    title: `${prefix} original`,
    organizationId: fixture.organizationId,
  });
  expect((await readDraft(savedId)).draft_data.basicInfo).toMatchObject({
    title: newTitle,
    organizationId: null,
  });

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(title).toHaveValue(newTitle);
  expect(draftId(page)).toBe(savedId);
  expect(new URL(page.url()).searchParams.get("creation")).toBe(creation);
  expect((await readDraft(originalId)).title).toBe(`${prefix} original`);
  expectNoBrowserFailures(failures);
});

test("edits made while the first autosave settles are persisted to that draft", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await loginAs(page, "admin");
  await page.goto("/projects/create", { waitUntil: "domcontentloaded" });
  const title = page.getByLabel("Project title", { exact: true });
  await expect(title).toHaveValue("");
  let held = false;
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let delivered = () => {};
  const delivery = new Promise<void>((resolve) => {
    delivered = resolve;
  });
  await page.route("**/projects/create?**", async (route) => {
    if (route.request().method() !== "POST" || held) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    held = true;
    await released;
    try {
      await route.fulfill({ response });
    } finally {
      delivered();
    }
  });
  try {
    await title.fill(`${prefix} first write`);
    await expect.poll(() => held, { timeout: 15_000 }).toBe(true);
    const editedTitle = `${prefix} edited during first write`;
    await title.fill(editedTitle);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    release();
    await delivery;
    await expect.poll(() => draftId(page), { timeout: 15_000 }).toMatch(uuid);
    const savedId = draftId(page)!;
    await expect
      .poll(async () => (await readDraft(savedId)).title, { timeout: 15_000 })
      .toBe(editedTitle);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(title).toHaveValue(editedTitle);
    expect((await readDraft(originalId)).title).toBe(`${prefix} original`);
    expectNoBrowserFailures(failures);
  } finally {
    release();
    if (held) await delivery;
  }
});

test("save as new draft moves subsequent autosave to the copy and preserves explicit resume", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await loginAs(page, "admin");
  await page.goto(`/projects/create?draft=${originalId}`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page.getByTestId("e2e-project-mock")).toHaveCount(0);
  const title = page.getByLabel("Project title", { exact: true });
  await expect(title).toHaveValue(`${prefix} original`);
  await expect(
    page.getByRole("combobox").filter({ hasText: "DVHS CSF" }),
  ).toBeVisible();
  const creationId = await waitForCreationSession(page);
  const actionUrls: URL[] = [];
  const documentNavigations: URL[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "POST" && url.pathname === "/projects/create")
      actionUrls.push(url);
    if (
      request.isNavigationRequest() &&
      request.frame() === page.mainFrame() &&
      url.pathname === "/projects/create"
    )
      documentNavigations.push(url);
  });
  await page
    .getByRole("button", { name: /^Drafts(?: \d+)?$/ })
    .filter({ visible: true })
    .click();
  const drafts = page.getByRole("dialog", { name: "My drafts", exact: true });
  await drafts
    .getByRole("button", { name: "Save as new draft", exact: true })
    .click();
  await expect
    .poll(() => draftId(page), { timeout: 15_000 })
    .not.toBe(originalId);
  const copyId = draftId(page);
  expect(copyId).toMatch(uuid);
  expect(new URL(page.url()).searchParams.get("creation")).toBe(creationId);
  await drafts.getByRole("button", { name: "Close", exact: true }).click();
  const editedTitle = `${prefix} copied and edited`;
  await title.fill(editedTitle);
  await expect
    .poll(async () => (await readDraft(copyId!)).title, { timeout: 15_000 })
    .toBe(editedTitle);
  await expect(title).toHaveValue(editedTitle);
  expect(actionUrls.length).toBeGreaterThanOrEqual(2);
  expect(
    actionUrls.every((url) => url.searchParams.get("creation") === creationId),
  ).toBe(true);
  expect(
    actionUrls.some((url) => url.searchParams.get("draft") === copyId),
  ).toBe(true);
  expect((await readDraft(originalId)).title).toBe(`${prefix} original`);
  expect((await readDraft(copyId!)).draft_data.basicInfo.organizationId).toBe(
    fixture.organizationId,
  );
  expect(documentNavigations).toEqual([]);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(title).toHaveValue(editedTitle);
  expect(draftId(page)).toBe(copyId);
  expect((await readDraft(originalId)).title).toBe(`${prefix} original`);
  expectNoBrowserFailures(failures);
});

test("My drafts uses saved order, scoped search and a reviewed version on a phone", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  const { data: other } = await fixture.admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.adviser.email)
    .single();
  if (!other?.id || other.id === ownerId)
    throw Error("Missing distinct local fixture");
  const otherId = randomUUID();
  const marker = randomUUID();
  // Keep the distinguishing word out of the shared random prefix. Search
  // matches words independently and a UUID can also contain “12”.
  const names = Array.from(
    { length: 13 },
    (_, index) => `${prefix} library entry-${index}`,
  );
  const items = names.map((title, index) => ({
    id: randomUUID(),
    user_id: ownerId,
    title,
    created_at: `2025-03-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    updated_at: `2025-06-${String(20 - index).padStart(2, "0")}T00:00:00Z`,
    draft_data: {
      eventType: "multiDay",
      basicInfo: {
        title,
        location: "Riverside Commons",
        description: "<p>Fresh</p><p>produce</p>",
      },
      schedule: { multiDay: [{ date: "2099-04-12" }] },
      privateFormValue: marker,
    },
  }));
  const { error } = await fixture.admin.from("project_drafts").insert([
    ...items,
    {
      id: otherId,
      user_id: other.id,
      created_at: items[0].created_at,
      updated_at: items[0].updated_at,
      title: `${prefix} private`,
      draft_data: {},
    },
  ]);
  if (error)
    throw Error(`Could not seed the isolated draft library (${error.code})`);
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await loginAs(page, "admin");
    const response = await page.goto("/projects/drafts", {
      waitUntil: "domcontentloaded",
    });
    const main = page.getByRole("main");
    const search = main.getByRole("searchbox", { name: "Search drafts" });
    await expect(search).toBeVisible();
    const content = await response!.text();
    expect(content).not.toContain(marker);
    expect(content).not.toContain(`${prefix} private`);
    await search.fill(`${prefix} library`);
    await expect(main.getByRole("heading", { level: 2 }).first()).toHaveText(
      names[0],
    );
    await expect(main.getByRole("heading", { level: 2 })).toHaveCount(12);
    await expect(main.getByText("Fresh produce").first()).toBeVisible();
    await expect(
      main.getByText("Multi-day · Apr 12, 2099").first(),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await main.getByRole("button", { name: "Next", exact: true }).click();
    await expect(main.getByRole("heading", { level: 2 })).toHaveCount(1);
    await expect(main.getByRole("heading", { level: 2 })).toHaveText(names[12]);
    await search.fill(`${prefix} Riverside produce`);
    await main
      .getByRole("combobox", { name: "Filter by organization" })
      .selectOption(fixture.organizationId);
    await expect(
      main.getByText("No matching drafts", { exact: true }),
    ).toBeVisible();
    await main.getByRole("button", { name: "Clear filters" }).click();
    await search.fill(`${prefix} DVHS`);
    await expect(
      main.getByRole("heading", { name: `${prefix} original`, exact: true }),
    ).toBeVisible();
    await expect(
      main.locator('[data-slot="card"]').getByText("DVHS CSF", { exact: true }),
    ).toBeVisible();
    await main
      .getByRole("button", { name: `Actions for ${prefix} original` })
      .click();
    await page.getByRole("menuitem", { name: "Delete draft" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(`${prefix} original`);
    const { error: editError } = await fixture.admin
      .from("project_drafts")
      .update({ title: `${prefix} elsewhere` })
      .eq("id", originalId)
      .eq("user_id", ownerId);
    if (editError) throw Error("Failed to advance the draft");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      main.getByText(/This draft changed or was removed/),
    ).toBeVisible();
    expect((await readDraft(originalId)).title).toBe(`${prefix} elsewhere`);
    await page.reload();
    await search.fill(names[12]);
    await main
      .getByRole("button", { name: `Actions for ${names[12]}`, exact: true })
      .click();
    await page.getByRole("menuitem", { name: "Delete draft" }).click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      main.getByText("No matching drafts", { exact: true }),
    ).toBeVisible();
    const remaining = await fixture.admin
      .from("project_drafts")
      .select("id")
      .eq("user_id", ownerId)
      .eq("title", names[12]);
    expect(remaining.error).toBeNull();
    expect(remaining.data).toHaveLength(0);
    expectNoBrowserFailures(failures);
  } finally {
    const { error: cleanup } = await fixture.admin
      .from("project_drafts")
      .delete()
      .eq("id", otherId)
      .eq("user_id", other.id);
    expect(cleanup, "Remove the other fictional draft").toBeNull();
  }
});

test("a stale editor preserves the newer edit and lets the owner save a new copy", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const first = await readDraft(originalId);
  await loginAs(page, "admin");
  await page.goto(`/projects/create?draft=${originalId}`);
  await waitForCreationSession(page);
  const title = page.getByLabel("Project title", { exact: true });
  await expect(title).toHaveValue(first.title);
  expect((await readDraft(originalId)).updated_at).toBe(first.updated_at);
  const otherTitle = `${prefix} from another tab`;
  const { error } = await fixture.admin
    .from("project_drafts")
    .update({
      title: otherTitle,
      draft_data: {
        ...first.draft_data,
        basicInfo: { ...first.draft_data.basicInfo, title: otherTitle },
      },
    })
    .eq("id", originalId)
    .eq("user_id", ownerId);
  if (error) throw Error("Could not simulate an edit from the other tab");
  const copyTitle = `${prefix} kept locally`;
  await title.fill(copyTitle);
  await expect(page.getByText(/This draft changed or was removed/)).toBeVisible(
    { timeout: 10000 },
  );
  expect((await readDraft(originalId)).title).toBe(otherTitle);
  await page
    .getByRole("button", { name: /^Drafts(?: \d+)?$/ })
    .filter({ visible: true })
    .click();
  const panel = page.getByRole("dialog", { name: "My drafts", exact: true });
  await panel
    .getByRole("button", { name: "Save as new draft", exact: true })
    .click();
  await expect.poll(() => draftId(page)).not.toBe(originalId);
  const newId = draftId(page)!;
  expect(newId).toMatch(uuid);
  expect((await readDraft(newId)).title).toBe(copyTitle);
  expect((await readDraft(originalId)).title).toBe(otherTitle);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByText(/This draft changed or was removed/)).toHaveCount(
    0,
  );
  expectNoBrowserFailures(failures);
});

test("replaying a completed publish keeps the later draft and offers the actual project", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  const projectId = randomUUID();
  const title = `${prefix} later changes`;
  const initialTitle = `${prefix} published`;
  const details = {
    location: "Local fixture venue",
    description: "Fictional community garden project for local acceptance.",
  };
  const schedule = {
    oneTime: {
      date: "2090-06-16",
      startTime: "09:00",
      endTime: "10:00",
      volunteers: 3,
    },
  };
  const { error: updated } = await fixture.admin
    .from("project_drafts")
    .update({
      title,
      draft_data: {
        step: 5,
        eventType: "oneTime",
        visibility: "unlisted",
        basicInfo: {
          ...details,
          title,
          organizationId: null,
          projectTimezone: "America/Los_Angeles",
        },
        schedule,
      },
    })
    .eq("user_id", ownerId)
    .eq("id", originalId);
  if (updated) throw new Error("Could not prepare the retained draft.");
  const { error } = await fixture.admin.from("projects").insert({
    id: projectId,
    creator_id: ownerId,
    creation_idempotency_key: originalId,
    title: initialTitle,
    ...details,
    schedule,
    event_type: "oneTime",
    project_timezone: "America/Los_Angeles",
    verification_method: "manual",
    require_login: true,
    status: "upcoming",
    visibility: "unlisted",
    workflow_status: "published",
  });
  if (error) throw new Error("Could not prepare the completed attempt.");
  try {
    await page.setViewportSize({ width: 320, height: 750 });
    await loginAs(page, "admin", `/projects/create?draft=${originalId}`);
    await waitForCreationSession(page);
    const submit = page.getByRole("button", {
      name: "Create project",
      exact: true,
    });
    await submit.click();
    const link = page.getByRole("link", { name: "View project in a new tab" });
    await expect(link).toHaveAttribute("href", `/projects/${projectId}`);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(submit).toBeDisabled();
    expect(draftId(page)).toBe(originalId);
    expect((await readDraft(originalId)).title).toBe(title);
    const live = await fixture.admin
      .from("projects")
      .select("id,title")
      .eq("creator_id", ownerId)
      .like("title", `${prefix}%`);
    expect(live.error).toBeNull();
    expect(live.data).toEqual([{ id: projectId, title: initialTitle }]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page
      .getByRole("button", { name: /^Drafts(?: \d+)?$/ })
      .filter({ visible: true })
      .click();
    const panel = page.getByRole("dialog", { name: "My drafts", exact: true });
    await panel
      .getByRole("button", { name: "Save as new draft", exact: true })
      .click();
    await expect.poll(() => draftId(page)).not.toBe(originalId);
    await panel.getByRole("button", { name: "Close", exact: true }).click();
    await expect(link).toHaveCount(0);
    await expect(submit).toBeEnabled();
    expect((await readDraft(draftId(page)!)).title).toBe(title);
    expect((await readDraft(originalId)).title).toBe(title);
    expectNoBrowserFailures(failures);
  } finally {
    const cleanup = await fixture.admin
      .from("projects")
      .delete()
      .eq("id", projectId)
      .eq("creator_id", ownerId);
    expect(cleanup.error, "Clean up the completed attempt").toBeNull();
  }
});
