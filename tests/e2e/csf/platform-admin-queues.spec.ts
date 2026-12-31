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
  // A streamed navigation can briefly include both the fallback and the
  // incoming layout. Require one visible skip target before measuring it.
  const content = page.locator("#" + PAGE_CONTENT_ID);
  await expect(content).toHaveCount(1);
  await expect(content).toBeVisible();
  const overflow = await content.evaluate((node) => ({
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
  const prior = "Earlier review " + id.slice(0, 8);
  // A full page plus one record proves both keyboard transitions. The
  // critical report remains the first visible item on the overview.
  const fixtures = Array.from({ length: 51 }, (_, index) => ({
    id: index === 0 ? id : randomUUID(),
    content_type: "project",
    content_id: IDS.publicProject,
    reason: index === 0 ? prior : "Synthetic pagination " + index,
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
    const olderLink = page.getByRole("link", { name: new RegExp(prior) });
    await expect(olderLink).toBeVisible();
    // A streamed refresh can retain the previous, hidden queue overview.
    const timestamp = page
      .getByRole("status")
      .locator("time[datetime]")
      .filter({
        hasText: /Queues loaded at/u,
        visible: true,
      });
    await expect(timestamp).toHaveCount(1);
    const beforeRefresh = await timestamp.getAttribute("datetime");
    expect(beforeRefresh).toBeTruthy();
    const refreshed = await client
      .from("content_reports")
      .update({ reason: fixture })
      .eq("id", id)
      .eq("reason", prior)
      .select("id")
      .single();
    expect(refreshed.error).toBeNull();
    const refresh = page.getByRole("button", {
      name: "Refresh overview",
      exact: true,
    });
    await refresh.focus();
    await page.keyboard.press("Enter");
    await expect(olderLink).toHaveCount(0);
    await expect(refresh).toBeFocused();
    await expect(timestamp).toHaveCount(1);
    await expect(timestamp).toBeVisible();
    await expect(timestamp).not.toHaveAttribute("datetime", beforeRefresh!);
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
    const flagsLink = page.getByRole("link", {
      name: "View flags",
      exact: true,
    });
    await expect(flagsLink).toBeVisible();
    await expectBounded(page);
    await flagsLink.click();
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

test("a moderator can remove verification and close exactly the selected case", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const failures = watchBrowserFailures(page);
  const { url, serviceRoleKey } = getCsfIsolatedSupabaseEnv();
  const client = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const org = randomUUID();
  const id = randomUUID();
  const reason = "Synthetic organization " + id.slice(0, 8);
  // No creator or reporter, so this exercises the no-recipient result without
  // creating a real notification or calling an email provider.
  const { error: insertError } = await client.from("organizations").insert({
    id: org,
    name: "Fictional organization",
    username: "enforce-" + org.slice(0, 8),
    type: "school",
    join_code: String(100000 + (Number.parseInt(org.slice(0, 6), 16) % 900000)),
    verified: true,
    created_by: null,
  });
  expect(insertError).toBeNull();
  try {
    const seed = await client.from("content_reports").insert({
      id,
      reason,
      content_id: org,
      content_type: "organization",
      priority: "critical",
      description: "Synthetic case",
      status: "pending",
      reporter_id: null,
    });
    expect(seed.error).toBeNull();
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginWithEmail(
      page,
      "platform.admin@local.test",
      "/admin/moderation",
    );
    await page
      .getByRole("row")
      .filter({ hasText: reason })
      .getByRole("button", { name: "Open case" })
      .click();
    const dialog = page.getByRole("dialog", { name: "Report details" });
    await expect(
      dialog.getByRole("button", { name: "Block content" }),
    ).toHaveCount(0);
    const remove = dialog.getByRole("button", {
      name: "Remove verification",
      exact: true,
    });
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeHidden({ timeout: 20000 });
    await expect(page.getByText(reason, { exact: true })).toHaveCount(0);
    const [organization, report, flags] = await Promise.all([
      client.from("organizations").select("verified").eq("id", org).single(),
      client
        .from("content_reports")
        .select("status,reviewed_by,resolved_at")
        .eq("id", id)
        .single(),
      client
        .from("content_flags")
        .select("flag_source,status")
        .eq("content_id", org),
    ]);
    expect(organization.data).toEqual({ verified: false });
    expect(report.data).toMatchObject({
      status: "resolved",
      reviewed_by: expect.any(String),
      resolved_at: expect.any(String),
    });
    expect(flags.data).toEqual([
      { flag_source: "moderator", status: "confirmed" },
    ]);
    expectNoBrowserFailures(failures);
  } finally {
    const cleanup = await Promise.all([
      client.from("content_flags").delete().eq("content_id", org),
      client.from("content_reports").delete().eq("id", id),
    ]);
    cleanup.push(await client.from("organizations").delete().eq("id", org));
    for (const result of cleanup) expect(result.error).toBeNull();
  }
});
