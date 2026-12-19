import { randomInt, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { expectNoHorizontalOverflow, localTestPassword } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("a phone user reviews a code, rejects another group and confirms a fresh code once", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 735 });
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const email = "join." + randomUUID() + "@local.test";
  const account = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: { full_name: "Local volunteer" },
  });
  const id = account.data.user?.id;
  if (!id || account.error) throw Error("Could not create the local volunteer");
  const main = page.getByRole("main");
  const memberships = async () => {
    const response = await admin
      .from("organization_members")
      .select("role,status,organization_id")
      .eq("user_id", id);
    if (response.error) throw Error("Could not confirm local memberships");
    return response.data;
  };
  const joinCode = async (organizationId: string) => {
    const result = await admin
      .from("organizations")
      .select("join_code")
      .eq("id", organizationId)
      .single();
    const code = result.data?.join_code;
    if (typeof code !== "string" || !/^\d{6}$/.test(code))
      throw Error("Missing local code");
    return code;
  };
  try {
    await withLocalClub(async (club) =>
      withLocalClub(async (other) => {
        const code = await joinCode(club.id);
        const different = await joinCode(other.id);
        const preview = "/organization/join?code=" + code;
        await page.goto(preview);
        await expect(main.getByText("Riverside Service Club")).toHaveCount(0);
        await expect(
          page.locator('meta[name="robots"]').first(),
        ).toHaveAttribute("content", /noindex/);
        const login = main.getByRole("link", { name: "Sign in to review" });
        await expect(login).toBeVisible();
        await login.click();
        await expect(main.locator('form[data-hydrated="true"]')).toBeVisible();
        await expect(
          main.getByText("Secure check ready", { exact: true }),
        ).toBeVisible();
        await main.getByRole("textbox", { name: "Email" }).fill(email);
        await main.getByLabel("Password").fill(localTestPassword());
        await main.getByRole("button", { name: "Login", exact: true }).click();
        await page.waitForURL((url) => url.pathname + url.search === preview);
        const confirm = main.getByRole("button", {
          name: "Join organization",
          exact: true,
        });
        await expect(confirm).toBeVisible();
        await expect(main.getByText(email, { exact: true })).toBeVisible();
        await expect(
          main.getByText("@" + club.path.split("/").pop(), { exact: true }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        expect(await memberships()).toEqual([]);
        await main.getByRole("button", { name: "Cancel", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/organization");
        expect(await memberships()).toEqual([]);

        await page.goto(club.path);
        await expect(
          page.locator('[data-organization-tabs-hydrated="true"]'),
        ).toBeVisible();
        await main
          .getByRole("button", { name: "Join", exact: true })
          .press("Enter");
        const dialog = page.getByRole("dialog");
        const input = dialog.getByLabel("Join code", { exact: true });
        await input.fill(different + "9");
        await expect(dialog.getByRole("alert")).toContainText("six digits");
        await input.fill(different);
        await expect(input).toHaveValue(different);
        const review = dialog.getByRole("button", {
          name: "Review organization",
        });
        await review.press("Enter");
        await expect(dialog.getByRole("alert")).toContainText("doesn’t match");
        await expectNoHorizontalOverflow(page);
        expect(await memberships()).toEqual([]);
        await input.fill(code.slice(0, 3) + "-" + code.slice(3));
        await expect(input).toHaveValue(code);
        await expect(dialog.getByRole("alert")).toHaveCount(0);
        await review.click();
        await expect(dialog.getByText(email, { exact: true })).toBeVisible();
        expect(await memberships()).toEqual([]);
        await expectNoHorizontalOverflow(page);
        let rotated = false;
        for (let attempt = 0; attempt < 5 && !rotated; attempt++) {
          const next = String(randomInt(100000, 1000000));
          if (next === code) continue;
          const change = await admin
            .from("organizations")
            .update({ join_code: next })
            .eq("id", club.id);
          if (change.error && change.error.code !== "23505")
            throw Error("Could not rotate the local join code");
          rotated = !change.error;
        }
        if (!rotated) throw Error("Could not assign a fresh local join code");
        const reassign = await admin
          .from("organizations")
          .update({ join_code: code })
          .eq("id", other.id);
        if (reassign.error)
          throw Error("Could not reassign the local join code");
        await dialog
          .getByRole("button", { name: "Join organization", exact: true })
          .click();
        await expect(dialog.getByRole("alert")).toContainText(
          "no longer valid",
        );
        expect(await memberships()).toEqual([]);
        await page.keyboard.press("Escape");
        await expect(dialog).not.toBeVisible();

        await page.goto("/organization");
        await main
          .getByRole("button", { name: "Join with code" })
          .first()
          .click();
        await input.fill(code);
        await expect(input).toHaveValue(code);
        await expect(dialog.getByRole("alert")).toHaveCount(0);
        await review.click();
        await expect(
          dialog.getByText("@" + other.path.split("/").pop(), { exact: true }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        expect(await memberships()).toEqual([]);
        await dialog
          .getByRole("button", { name: "Join organization", exact: true })
          .press("Enter");
        await page.waitForURL((url) => url.pathname === other.path);
        const joined = [
          { organization_id: other.id, role: "member", status: "active" },
        ];
        expect(await memberships()).toEqual(joined);

        await page.goto(preview);
        await confirm.press("Enter");
        await page.waitForURL((url) => url.pathname === other.path);
        expect(await memberships()).toEqual(joined);
        await page.goto("/organization/join?code=invalid");
        await expect(main.getByText(/This join link is invalid/)).toBeVisible();
        expect(await memberships()).toEqual(joined);
      }),
    );
  } finally {
    const deleted = await admin.auth.admin.deleteUser(id);
    expect(deleted.error, "Fictional volunteer cleanup").toBeNull();
  }
});
