import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { localActors, loginAs } from "./helpers";

test("a closed inbox reads only the badge and an open inbox pages equal timestamps without totals", async ({
  page,
}) => {
  const { url, serviceRoleKey } = getCsfIsolatedSupabaseEnv();
  const db = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const result = await db
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (result.error || !result.data)
    throw new Error("Missing fictional notification recipient");
  const owner = result.data.id;
  const prefix = "Fictional inbox " + randomUUID().slice(0, 8);
  const ids = Array.from({ length: 13 }, () => randomUUID())
    .sort()
    .reverse();
  const notices = ids.map((id, index) => ({
    id,
    user_id: owner,
    title: prefix + " " + index,
    body: "Synthetic message",
    severity: "info",
    type: "general",
    read: false,
    displayed: false,
    created_at: "2039-01-02T07:34:01.000127+00:00",
    action_url: index === 0 ? "//external.invalid" : null,
  }));
  const requests: URL[] = [];
  let countReads = 0;
  page.on("request", (request) => {
    const endpoint = new URL(request.url());
    if (endpoint.pathname !== "/rest/v1/notifications") return;
    if (request.method() === "GET") requests.push(endpoint);
    if (request.method() === "HEAD") countReads++;
  });
  await page.setViewportSize({ width: 1280, height: 850 });
  try {
    expect((await db.from("notifications").insert(notices)).error).toBeNull();
    await loginAs(page, "member", "/dashboard");
    const bell = page.getByRole("button", {
      name: "Notifications",
      exact: true,
    });
    await expect(bell).toBeVisible();
    await expect(bell).toContainText("9+");
    expect(countReads).toBeGreaterThan(0);
    expect(requests).toHaveLength(0);
    await bell.click();
    const first = page.getByText(prefix + " 0", { exact: false }).first();
    await expect(first).toBeVisible();
    await expect(page.getByText(prefix + " 9", { exact: false })).toBeVisible();
    expect(requests).toHaveLength(1);
    await page
      .getByText(prefix + " 9", { exact: false })
      .scrollIntoViewIfNeeded();
    await expect(
      page.getByText(prefix + " 12", { exact: false }),
    ).toBeVisible();
    expect(requests).toHaveLength(2);
    for (const req of requests) {
      expect(req.searchParams.get("user_id")).toBe("eq." + owner);
      expect(req.searchParams.get("select")).not.toContain("*");
      expect(req.searchParams.get("limit")).toBe("11");
    }
    expect(requests[1].searchParams.get("or")).toContain(ids[9]);
    const rows = page.getByRole("button", { name: new RegExp(prefix) });
    await expect(rows).toHaveCount(13);
    await first.click();
    const detail = page.getByRole("dialog", { name: prefix + " 0" });
    await expect(detail).toBeVisible();
    await expect(detail.getByText("//external.invalid")).toHaveCount(0);
    const unread = await db
      .from("notifications")
      .select("id", { head: true, count: "exact" })
      .in("id", ids)
      .eq("read", false);
    expect(unread.error).toBeNull();
    expect(unread.count).toBe(12);
    await page.keyboard.press("Escape");
    await expect(detail).toHaveCount(0);
    await bell.click();
    await expect(page.getByText(prefix + " 0", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Unread.*Fictional inbox/ }).first(),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("heading", { name: "Notifications", exact: true }),
    ).toHaveCount(0);
  } finally {
    const cleanup = await db
      .from("notifications")
      .delete()
      .eq("user_id", owner)
      .in("id", ids);
    expect(cleanup.error).toBeNull();
  }
});
