import { readFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, localActors, loginAs } from "./helpers";
import { withLocalClub } from "./organization-fixture";

async function calendarFile(page: Page, button: Locator) {
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.ics$/);
  return (await readFile(await file.path(), "utf8")).replace(/\r\n /gu, "");
}

test("a dashboard download and a cancellation use only the volunteer's chosen shift", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const { data: member, error } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (error || !member) throw new Error("Missing fictional volunteer.");
  const requests: string[] = [];
  await page.context().route("**/*", (route) => {
    const origin = new URL(route.request().url());
    if (["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
      return route.continue();
    requests.push(origin.origin);
    return route.abort("blockedbyclient");
  });
  await withLocalClub(async ({ id, projectIds }) => {
    const projectId = projectIds[0];
    const slot = { startTime: "09:00", endTime: "11:00", volunteers: 8 };
    const changed = await admin
      .from("projects")
      .update({
        event_type: "multiDay",
        require_login: true,
        schedule: {
          multiDay: [
            { date: "2090-01-09", slots: [{ ...slot, name: "Set up tables" }] },
            {
              date: "2090-07-09",
              slots: [{ ...slot, name: "Restock shelves" }],
            },
          ],
        },
      })
      .eq("id", projectId)
      .eq("organization_id", id);
    expect(changed.error).toBeNull();
    const identity = { project_id: projectId, user_id: member.id };
    const signups = await admin.from("project_signups").insert([
      { ...identity, schedule_id: "1-0", status: "approved" },
      { ...identity, schedule_id: "2090-07-09-1-0", status: "cancelled" },
    ]);
    expect(signups.error).toBeNull();
    try {
      await page.setViewportSize({ width: 375, height: 810 });
      await loginAs(page, "member", "/dashboard");
      const dashboard = page.locator("[data-tour-id=dashboard-upcoming]");
      const calendar = await calendarFile(
        page,
        dashboard.getByRole("button", {
          name: /save calendar file for Pantry restock/i,
        }),
      );
      expect(calendar).toContain("DTSTART:20900709T160000Z");
      expect(calendar).toContain("DTEND:20900709T180000Z");
      expect(calendar).toContain("STATUS:CONFIRMED");
      expect(calendar).toContain("Restock shelves");
      expect(calendar).not.toContain("Set up tables");
      await expectNoHorizontalOverflow(page);
      await dashboard.getByRole("link", { name: "Pantry restock" }).click();

      await page
        .getByRole("button", { name: "Sign up", exact: true })
        .first()
        .click();
      const preview = page.getByRole("dialog", {
        name: "Confirm your sign-up",
      });
      await expect(preview).toBeVisible();
      const tentative = await calendarFile(
        page,
        preview.getByRole("button", { name: "Download calendar file" }),
      );
      expect(tentative).toContain("DTSTART:20900109T170000Z");
      expect(tentative).toContain("STATUS:TENTATIVE");
      expect(tentative).toContain("Set up tables");
      expect(tentative).not.toContain("Restock shelves");
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();

      const cancel = page.getByRole("button", {
        name: "Cancel signup",
        exact: true,
      });
      await cancel.first().click();
      const dialog = page.getByRole("dialog", { name: "Cancel your signup?" });
      await expect(dialog).toContainText("Restock shelves");
      await dialog.getByRole("button", { name: "Keep signup" }).click();
      await expect(dialog).toBeHidden();
      await cancel.first().click();
      await dialog.getByRole("button", { name: "Cancel signup" }).click();
      await expect(dialog).toBeHidden();
      const stored = await admin
        .from("project_signups")
        .select("status")
        .eq("project_id", projectId)
        .eq("user_id", member.id);
      expect(stored.error).toBeNull();
      expect(stored.data?.map((row) => row.status)).toEqual([
        "cancelled",
        "cancelled",
      ]);
      await page.reload();
      await expect(cancel).toHaveCount(0);
      await page.goto("/dashboard");
      await expect(
        dashboard.getByRole("link", { name: "Pantry restock" }),
      ).toHaveCount(0);
      expect(requests).toEqual([]);
    } finally {
      const removed = await admin
        .from("project_signups")
        .delete()
        .eq("project_id", projectId);
      expect(removed.error).toBeNull();
    }
  });
});

test("a volunteer can choose any upcoming shift by keyboard on a small screen", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const { data: member, error } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (error || !member) throw new Error("Missing fictional volunteer.");

  await withLocalClub(async ({ id, projectIds }) => {
    const projectId = projectIds[0];
    const slot = { startTime: "09:00", endTime: "11:00", volunteers: 8 };
    const change = await admin
      .from("projects")
      .update({
        event_type: "multiDay",
        schedule: {
          multiDay: [
            { date: "2090-01-09", slots: [{ ...slot, name: "Set up tables" }] },
            {
              date: "2090-07-09",
              slots: [{ ...slot, name: "Restock shelves" }],
            },
          ],
        },
      })
      .eq("id", projectId)
      .eq("organization_id", id);
    expect(change.error).toBeNull();
    // Signup order is intentionally the reverse of event order.
    const identity = {
      project_id: projectId,
      user_id: member.id,
      status: "approved",
    };
    const inserted = await admin.from("project_signups").insert([
      { ...identity, schedule_id: "1-0", created_at: "2026-01-01T00:00:00Z" },
      {
        ...identity,
        schedule_id: "2090-01-09-0-0",
        created_at: "2026-01-02T00:00:00Z",
      },
    ]);
    expect(inserted.error).toBeNull();
    try {
      await page.setViewportSize({ width: 320, height: 740 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await loginAs(page, "member", "/projects/" + projectId);
      const region = page.getByRole("region", { name: "Your signup" });
      const chooser = region.getByRole("combobox", { name: "Choose a shift" });
      await expect(chooser).toBeEnabled();
      await expect(chooser).toHaveValue("1");
      const current = region.getByRole("group", { name: /^Shift \d of 2$/ });
      await expect(current).toHaveCount(1);
      await expect(current).toContainText("Set up tables");
      await expect(current).toContainText("Check in with the organizer");
      await expect(
        region.getByRole("button", { name: "Next shift" }),
      ).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await chooser.focus();
      // Native select arrows can open an OS menu on macOS. The numbered
      // labels also allow direct keyboard selection without a pointer.
      await chooser.press("1");
      await expect(chooser).toHaveValue("0");
      await expect(current).toContainText("Restock shelves");
      await expect(
        region.getByRole("button", { name: "Previous shift" }),
      ).toBeDisabled();
      await region.getByRole("button", { name: "Next shift" }).click();
      await expect(current).toContainText("Set up tables");
      await expect(chooser).toHaveValue("1");
      const previous = region.getByRole("button", { name: "Previous shift" });
      await previous.focus();
      await previous.press("Enter");
      await expect(chooser).toHaveValue("0");
      await expect(current).toContainText("Restock shelves");
      await chooser.selectOption("1");
      await expect(current).toContainText("Set up tables");
      await expectNoHorizontalOverflow(page);
    } finally {
      const removed = await admin
        .from("project_signups")
        .delete()
        .eq("project_id", projectId)
        .eq("user_id", member.id);
      expect(removed.error).toBeNull();
    }
  });
});
