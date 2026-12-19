import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoBrowserFailures,
  expectNoHorizontalOverflow,
  localActors,
  loginAs,
  watchBrowserFailures,
} from "./helpers";
import { withLocalClub } from "./organization-fixture";

const panel = (page: Page) =>
  page.locator('[data-slot="settings-section"]').filter({
    has: page.getByRole("heading", { name: "Staff invite link", exact: true }),
  });
const button = (page: Page, name: string) =>
  panel(page).getByRole("button", { name, exact: true });
const link = (page: Page) =>
  panel(page).getByRole("textbox", { name: "Link", exact: true });
const accept = (page: Page, name: string) =>
  page
    .getByRole("alertdialog")
    .getByRole("button", { name, exact: true })
    .click();

test("a second admin cannot replace or revoke a newer staff link from an old review", async ({
  page,
  browser,
  baseURL,
}) => {
  await withLocalClub(async (club) => {
    const local = getCsfIsolatedSupabaseEnv();
    const db = createClient(local.url, local.serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: officer } = await db
      .from("profiles")
      .select("id")
      .eq("email", localActors.adviser.email)
      .single();
    if (!officer) throw Error("Missing secondary local administrator");
    const add = await db.from("organization_members").insert({
      organization_id: club.id,
      user_id: officer.id,
      role: "admin",
      status: "active",
    });
    expect(add.error).toBeNull();
    const route = club.path + "/settings?section=invitations";
    await page.setViewportSize({ width: 320, height: 770 });
    const other = await browser.newPage({
      baseURL,
      viewport: { width: 1280, height: 860 },
    });
    const failures = [watchBrowserFailures(page), watchBrowserFailures(other)];
    try {
      await loginAs(page, "admin", route);
      await expect(button(page, "Generate link")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await button(page, "Generate link").click();
      await expect(link(page)).toBeVisible();
      const first = await link(page).inputValue();
      expect(new URL(first).pathname).toBe("/organization/join/staff");
      expect(new URL(first).searchParams.get("org")).toBe(
        club.path.split("/").at(-1),
      );
      await expectNoHorizontalOverflow(page);
      await loginAs(other, "adviser", route);
      await expect(link(other)).toBeVisible();
      expect((await link(other).inputValue()) === first).toBe(true);
      await button(other, "Revoke").click();
      await button(page, "Replace link").click();
      await accept(page, "Cancel");
      expect((await link(page).inputValue()) === first).toBe(true);
      await button(page, "Replace link").click();
      await accept(page, "Replace link");
      await expect
        .poll(
          async () =>
            (await link(page).count()) === 1 &&
            (await link(page).inputValue()) !== first,
        )
        .toBe(true);
      const second = await link(page).inputValue();
      await accept(other, "Revoke link");
      await expect(panel(other).getByRole("alert")).toContainText("changed");
      await expect(link(other)).toHaveCount(0);
      await expect(button(other, "Generate link")).toHaveCount(0);
      await button(other, "Check link status").click();
      await expect(link(other)).toBeVisible();
      expect((await link(other).inputValue()) === second).toBe(true);
      await button(other, "Revoke").click();
      await accept(other, "Revoke link");
      await expect(button(other, "Generate link")).toBeVisible();
      await page.reload();
      await expect(button(page, "Generate link")).toBeVisible();
      await expect(link(page)).toHaveCount(0);
      for (const errors of failures) expectNoBrowserFailures(errors);
    } finally {
      await other.close();
    }
  });
});
