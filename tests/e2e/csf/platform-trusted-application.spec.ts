import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoHorizontalOverflow,
  localTestPassword,
  loginWithEmail,
} from "./helpers";

test("a volunteer applies once and a separate administrator reviews the account on a phone", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(140_000);
  const local = getCsfIsolatedSupabaseEnv();
  const db = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const suffix = randomUUID().slice(0, 8);
  const email = "organizer." + suffix + "@local.test";
  const contact = "pantry." + suffix + "@local.test";
  const name = "Fictional organizer " + suffix;
  const reason = "I will run weekly pantry restocking with local volunteers.";
  const account = await db.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: { full_name: name },
  });
  const userId = account.data.user?.id;
  if (!userId || account.error)
    throw Error("Could not create a local applicant.");
  const reviewer = await browser.newPage({
    baseURL,
    viewport: { width: 360, height: 780 },
    reducedMotion: "reduce",
  });
  let notificationId: string | undefined;
  const read = async () => {
    const result = await db
      .from("trusted_member")
      .select("name,email,reason,status")
      .eq("user_id", userId);
    if (result.error) throw Error("Could not check the local application.");
    return result.data;
  };
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await loginWithEmail(page, email, "/organization/create");
    const main = page.getByRole("main");
    await main.getByRole("link", { name: "Apply for access" }).click();
    await expect(main.getByLabel("Contact email")).toHaveValue(email);
    await main.getByLabel("Full name").fill(name);
    await main.getByLabel("Contact email").fill(contact);
    const submit = main.getByRole("button", { name: "Submit application" });
    await submit.click();
    await expect(main.getByText(/at least 10 characters/)).toBeVisible();
    expect(await read()).toEqual([]);
    await main.getByLabel("What would you like to organize?").fill(reason);
    await expectNoHorizontalOverflow(page);
    await submit.click();
    await expect(main.getByText(/application is under review/i)).toBeVisible();
    const saved = [{ name, email: contact, reason, status: null }];
    expect(await read()).toEqual(saved);
    await page.goto("/organization");
    await expect(
      main.getByText(/Trusted Member application is under review/),
    ).toBeVisible();
    await expect(
      main.getByRole("link", { name: "View application" }),
    ).toBeVisible();
    await expect(main.getByText("Apply for access")).toHaveCount(0);
    await page.goto("/organization/create");
    await expect(
      main.getByText(/don't need to apply again|don’t need to apply again/),
    ).toBeVisible();
    await expect(
      main.getByRole("textbox", { name: "Organization name" }),
    ).toHaveCount(0);
    const reviewerEmail = "platform.admin@local.test";
    const admin = await db
      .from("profiles")
      .select("id")
      .eq("email", reviewerEmail)
      .single();
    if (admin.error || !admin.data) throw Error("Missing local reviewer.");
    const alerts = await db
      .from("notifications")
      .select("id,title,body,action_url,data")
      .eq("user_id", admin.data.id)
      .eq("action_url", "/admin/trusted-members")
      .eq("data->>batchKey", "trusted_member_application")
      .eq("read", false);
    expect(alerts.error).toBeNull();
    expect(alerts.data).toHaveLength(1);
    notificationId = alerts.data?.[0]?.id;
    expect(alerts.data?.[0]?.data).toMatchObject({
      count: 1,
      lastEvent: { type: "trusted_member_application" },
    });
    for (const text of [name, email, contact, reason, userId])
      expect(JSON.stringify(alerts.data)).not.toContain(text);
    await loginWithEmail(reviewer, reviewerEmail, "/admin/trusted-members");
    const adminPage = reviewer.getByRole("main");
    const queue = adminPage.getByRole("region", { name: "Application review" });
    const search = queue.getByRole("searchbox");
    await expect(queue.getByLabel("Application status")).toHaveValue("pending");
    await search.fill("does-not-exist-" + suffix);
    await expect(queue.getByText(/No applications match/)).toBeVisible();
    await search.fill(contact);
    const approve = queue.getByRole("button", {
      name: new RegExp("^Approve " + name),
    });
    await expect(approve).toBeVisible();
    await expectNoHorizontalOverflow(reviewer);
    await approve.press("Enter");
    const confirm = reviewer.getByRole("alertdialog");
    await expect(confirm.getByText(email, { exact: true })).toBeVisible();
    await expect(confirm.getByText(contact, { exact: true })).toBeVisible();
    await expect(confirm.getByText(reason, { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(reviewer);
    await confirm.getByRole("button", { name: "Cancel" }).click();
    expect(await read()).toEqual(saved);
    await approve.click();
    await confirm.getByRole("button", { name: "Approve application" }).click();
    await expect.poll(async () => (await read())[0]?.status).toBe(true);
    await expect(approve).toHaveCount(0);
    await queue.getByLabel("Application status").selectOption("approved");
    await expect(queue.getByText(email, { exact: true })).toBeVisible();
    await expect(
      queue.getByRole("button", { name: /Revoke access for/ }),
    ).toBeVisible();
    await page.goto("/trusted-member");
    await expect(main.getByText("You’re a Trusted Member")).toBeVisible();
    await main.getByRole("link", { name: "Create organization" }).click();
    await expect(
      main.getByRole("textbox", { name: "Organization name" }),
    ).toBeVisible();

    await adminPage.getByRole("button", { name: "Add trusted member" }).click();
    const add = reviewer.getByRole("dialog", { name: "Add trusted member" });
    const needle = add.getByLabel("Search accounts");
    await needle.fill(email);
    await needle.press("Enter");
    const candidate = add.getByRole("button", { name: "Review " + email });
    await expect(candidate).toBeVisible();
    await needle.fill("someone-else");
    await expect(candidate).toHaveCount(0);
    await expect(add.getByText("No users found.")).toHaveCount(0);
    await needle.fill(email);
    await needle.press("Enter");
    await candidate.click();
    await expect(
      reviewer
        .getByRole("dialog", { name: "Grant Trusted Member access?" })
        .getByText(email, { exact: true }),
    ).toBeVisible();
    await reviewer.keyboard.press("Escape");
    expect(await read()).toEqual([{ ...saved[0], status: true }]);
  } finally {
    await reviewer.close();
    if (notificationId) {
      const removed = await db
        .from("notifications")
        .delete()
        .eq("id", notificationId)
        .eq("action_url", "/admin/trusted-members");
      expect(removed.error).toBeNull();
    }
    const membership = await db
      .from("trusted_member")
      .delete()
      .eq("user_id", userId);
    const accountRemoval = await db.auth.admin.deleteUser(userId);
    expect([membership.error, accountRemoval.error]).toEqual([null, null]);
  }
});
