import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoHorizontalOverflow,
  localTestPassword,
  loginWithEmail,
} from "./helpers";

test("create a private club on a phone, reconcile a lost response, then save a profile independently of member visibility", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const suffix = randomUUID().slice(0, 8);
  const email = "founder." + suffix + "@local.test";
  const username = "neighborhood-" + suffix;
  const account = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: { full_name: "Local organizer" },
  });
  const id = account.data.user?.id;
  if (!id || account.error) throw Error("Could not create a local organizer");
  try {
    const trusted = await admin.from("trusted_member").insert({
      id,
      user_id: id,
      name: "Local organizer",
      email,
      status: true,
      reason: "Fictional club",
    });
    if (trusted.error)
      throw Error("Could not prepare the local trusted member");
    await page.setViewportSize({ width: 360, height: 780 });
    await loginWithEmail(page, email, "/organization/create");
    const main = page.getByRole("main");
    const name = main.getByRole("textbox", { name: /Organization name/ });
    const handle = main.getByRole("textbox", { name: /Username/ });
    await expect(name).toBeVisible();
    await name.fill("Café Service Club");
    await expect(handle).toHaveValue("cafe-service-club");
    await handle.fill("join");
    await expect(main.getByText(/That username is reserved/)).toBeVisible();
    await handle.fill(username);
    await name.fill("Neighborhood club");
    await expect(handle).toHaveValue(username);
    await main
      .getByRole("textbox", { name: /Description/ })
      .fill("We sort and pack food for neighbors.");
    await main
      .getByRole("textbox", { name: "Website" })
      .fill("community.example.org");
    await expect(main.getByText("Address available")).toBeVisible();
    await expect(
      main.getByRole("switch", { name: "Show members publicly" }),
    ).not.toBeChecked();
    await expect(
      main.getByRole("region", { name: "Public page preview" }),
    ).toContainText("Neighborhood club");
    await expectNoHorizontalOverflow(page);
    const read = async () => {
      const response = await admin
        .from("organizations")
        .select("id,name,username,website,show_members_publicly")
        .eq("created_by", id);
      if (response.error) throw Error("Cannot read synthetic group");
      return response.data;
    };
    let attempts = 0;
    await page.route("**/organization/create", async (route) => {
      const request = route.request();
      if (
        request.method() !== "POST" ||
        !request.headers()["next-action"] ||
        !request.postData()?.includes('"requestId"')
      )
        return route.continue();
      attempts++;
      if (attempts === 1) {
        const sent = await route.fetch();
        if (!sent.ok()) throw Error("Failed first organization submission");
        await sent.dispose();
        return route.abort("failed");
      }
      return route.continue();
    });
    const submit = main.getByRole("button", {
      name: "Create organization",
      exact: true,
    });
    await submit.click();
    await expect(
      main.getByRole("alert").filter({ hasText: /couldn.t confirm creation/i }),
    ).toBeVisible();
    const saved = await read();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      username,
      name: "Neighborhood club",
      website: "https://community.example.org",
      show_members_publicly: false,
    });
    await submit.click();
    const path = "/organization/" + username;
    await page.waitForURL((url) => url.pathname === path);
    expect(attempts).toBe(2);
    expect(await read()).toEqual(saved);
    const members = await admin
      .from("organization_members")
      .select("role,status,user_id")
      .eq("organization_id", saved[0].id);
    expect(members.data).toEqual([
      { user_id: id, role: "admin", status: "active" },
    ]);
    await page.goto(path + "/settings?section=general");
    await expect(
      main.getByRole("textbox", { name: "Organization name" }),
    ).toHaveValue("Neighborhood club");
    await expect(handle).toHaveValue(username);
    await handle.fill("create");
    await expect(main.getByText(/That username is reserved/)).toBeVisible();
    let renamePosts = 0;
    const countPosts = (request: import("@playwright/test").Request) => {
      if (
        request.method() === "POST" &&
        request.url().includes(path + "/settings")
      )
        renamePosts++;
    };
    page.on("request", countPosts);
    await main
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect(handle).toHaveAttribute("aria-invalid", "true");
    await expect(main.getByText(/That username is reserved/)).toBeVisible();
    expect(renamePosts).toBe(0);
    expect((await read())[0].username).toBe(username);
    page.off("request", countPosts);
    await handle.fill(username);
    await expect(main.getByText(/That username is reserved/)).toHaveCount(0);
    const other = await page.context().newPage();
    try {
      await other.goto(path + "/settings?section=members");
      const visibility = other.getByRole("switch", {
        name: "Show members publicly",
      });
      await expect(visibility).not.toBeChecked();
      await visibility.click();
      const confirm = other.getByRole("button", {
        name: "Save changes",
        exact: true,
      });
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect
        .poll(async () => (await read())[0].show_members_publicly)
        .toBe(true);
      await expectNoHorizontalOverflow(other);
    } finally {
      await other.close();
    }
    await name.fill("Neighborhood food club");
    await main
      .getByRole("button", { name: "Save changes", exact: true })
      .click();
    await expect
      .poll(async () => (await read())[0])
      .toMatchObject({
        name: "Neighborhood food club",
        show_members_publicly: true,
      });
    await expectNoHorizontalOverflow(page);
  } finally {
    const removed = await admin
      .from("organizations")
      .delete()
      .eq("created_by", id)
      .eq("username", username);
    // The trusted-member deletion trigger synchronizes the profile. Remove
    // this fixture with the same database role that created it before Auth
    // runs its own cascade.
    const trust = await admin
      .from("trusted_member")
      .delete()
      .eq("id", id)
      .eq("user_id", id);
    const deleted = await admin.auth.admin.deleteUser(id);
    expect([
      removed.error?.code,
      trust.error?.code,
      deleted.error?.code,
    ]).toEqual([undefined, undefined, undefined]);
  }
});
