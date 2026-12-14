import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { IDS } from "../../../scripts/local-dev/seed-platform-fixtures.mjs";
import { PAGE_CONTENT_ID } from "@/components/layout/content-targets";
import {
  expectNoBrowserFailures,
  loginWithEmail,
  watchBrowserFailures,
} from "./helpers";

async function expectBounded(page: Page) {
  const overflow = await page
    .locator("#" + PAGE_CONTENT_ID)
    .evaluate((node) => ({
      content: node.scrollWidth - node.clientWidth,
      document: document.documentElement.scrollWidth - innerWidth,
    }));
  expect(overflow.content).toBeLessThanOrEqual(1);
  expect(overflow.document).toBeLessThanOrEqual(1);
}

test("admin overview links to the intended queues on small and large screens", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const failures = watchBrowserFailures(page);
  const { url, serviceRoleKey } = getCsfIsolatedSupabaseEnv();
  const client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const id = randomUUID();
  const fixture = "Synthetic review " + id.slice(0, 8);
  // A full page plus one record proves both keyboard transitions. The
  // critical report remains the first visible item on the overview.
  const fixtures = Array.from({ length: 51 }, (_, index) => ({
    id: index === 0 ? id : randomUUID(),
    content_type: "project",
    content_id: IDS.publicProject,
    reason: index === 0 ? fixture : "Synthetic pagination " + index,
    priority: index === 0 ? "critical" : "low",
    description: "Fictional queue description",
    status: "under_review",
    created_at: new Date(Date.UTC(2020, 0, 1, 0, 0, index)).toISOString(),
  }));
  const { error } = await client.from("content_reports").insert(fixtures);
  expect(error).toBeNull();
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 320, height: 800 });
    await loginWithEmail(page, "platform.admin@local.test", "/admin");
    await expect(
      page.getByRole("heading", { name: "Admin overview", exact: true }),
    ).toBeVisible();
    const link = page.getByRole("link", { name: new RegExp(fixture) });
    await expect(link).toBeVisible();
    await expect(page.getByText("Fictional queue description")).toHaveCount(0);
    await expectBounded(page);
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("tab", { name: "In review", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(fixture, { exact: true })).toBeVisible();
    await expectBounded(page);
    const pager = page.getByRole("navigation", { name: "User reports pages" });
    const next = pager.getByRole("button", { name: "Next", exact: true });
    const previous = pager.getByRole("button", {
      name: "Previous",
      exact: true,
    });
    await next.focus();
    await page.keyboard.press("Enter");
    await expect(pager.getByText("Page 2", { exact: true })).toBeVisible();
    await expect(next).toBeFocused();
    await expect(next).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(fixture, { exact: true })).toHaveCount(0);
    await expectBounded(page);
    await page.keyboard.press("Shift+Tab");
    await expect(previous).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(pager.getByText("Page 1", { exact: true })).toBeVisible();
    await expect(previous).toBeFocused();
    await expect(previous).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(fixture, { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: "Escalated", exact: true }).click();
    await expect(
      page.getByRole("tab", { name: "Escalated", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText(fixture, { exact: true })).toHaveCount(0);
    await page.getByRole("tab", { name: "In review", exact: true }).click();
    await expect(page.getByText(fixture, { exact: true })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 920 });
    await page.goto("/admin");
    await expectBounded(page);
    await page.getByRole("link", { name: "View flags", exact: true }).click();
    await expect(page.getByRole("tab", { name: /^Flags \(/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByRole("heading", { name: "AI and system flags", exact: true }),
    ).toBeVisible();
    await expectBounded(page);
    expectNoBrowserFailures(failures);
  } finally {
    const cleanup = await client
      .from("content_reports")
      .delete()
      .in(
        "id",
        fixtures.map((row) => row.id),
      );
    expect(cleanup.error).toBeNull();
  }
});
