import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { fixtureJoinCode } from "../../../scripts/local-dev/seed-platform-fixtures.mjs";
import { localActors, localTestPassword, loginAs } from "./helpers";

test("a chapter staff invitation is visible to its recipient and refuses another account", async ({
  page,
}) => {
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false },
  });
  const organizationId = randomUUID();
  const invitationId = randomUUID();
  const token = randomUUID();
  const username = `invitation-fixture-${organizationId.slice(0, 8)}`;
  const name = `Fictional invitation ${organizationId.slice(0, 8)}`;
  const path = `/organization/join/invite?token=${token}`;
  const { data: inviter, error: inviterError } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.admin.email)
    .single();
  expect(inviterError).toBeNull();
  if (!inviter)
    throw new Error("Fictional invitation administrator is missing");
  try {
    const { error: orgError } = await admin.from("organizations").insert({
      id: organizationId,
      name,
      username,
      type: "school",
      join_code: fixtureJoinCode(organizationId),
      created_by: inviter.id,
    });
    expect(orgError).toBeNull();
    const { error: ownerError } = await admin
      .from("organization_members")
      .insert({
        organization_id: organizationId,
        user_id: inviter.id,
        role: "admin",
        status: "active",
      });
    expect(ownerError).toBeNull();
    const { error: inviteError } = await admin
      .from("organization_invitations")
      .insert({
        id: invitationId,
        organization_id: organizationId,
        email: localActors.outsider.email,
        role: "staff",
        token,
        invited_by: inviter.id,
        invited_full_name: "Fictional private recipient",
        invited_phone: "+12025550123",
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
      });
    expect(inviteError).toBeNull();

    await page.goto("/organization/join/invite?token=not-a-token");
    await expect(
      page.getByRole("heading", { name: "Invitation Not Found", exact: true }),
    ).toBeVisible();
    const preview = await page.goto(path);
    const html = await preview!.text();
    for (const privateField of [
      localActors.outsider.email,
      "Fictional private recipient",
      "+12025550123",
    ])
      expect(html).not.toContain(privateField);
    await expect(
      page.getByText("Invitation Not Found", { exact: true }),
    ).toHaveCount(0);
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
    const main = page.getByRole("main");
    const handoff = new URLSearchParams({ redirect: path });
    await expect(
      main.getByRole("link", { name: "Sign in", exact: true }),
    ).toHaveAttribute("href", `/login?${handoff}`);
    await expect(
      main.getByRole("link", { name: "Create account", exact: true }),
    ).toHaveAttribute("href", `/signup?${handoff}`);

    await loginAs(page, "admin", path);
    await expect(
      main.getByRole("button", { name: "Switch account" }),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: "Accept Invitation" }),
    ).toHaveCount(0);
    await expect(main).not.toContainText(localActors.outsider.email);
    const before = await admin
      .from("organization_invitations")
      .select("status, accepted_by")
      .eq("id", invitationId)
      .single();
    expect(before.error).toBeNull();
    expect(before.data).toEqual({ status: "pending", accepted_by: null });

    await main.getByRole("button", { name: "Switch account" }).click();
    await expect(page).toHaveURL(`/login?${handoff}`);
    await main.getByRole("link", { name: "Sign up", exact: true }).click();
    await expect(page).toHaveURL(`/signup?${handoff}`);
    await expect(
      main.getByRole("textbox", { name: "Email", exact: true }),
    ).toHaveValue("");
    await main.getByRole("link", { name: "Login", exact: true }).click();
    await expect(page).toHaveURL(`/login?${handoff}`);
    await expect(main.locator('form[data-hydrated="true"]')).toBeVisible();
    await expect(
      main.getByText("Secure check ready", { exact: true }),
    ).toBeVisible();
    await main
      .getByRole("textbox", { name: "Email", exact: true })
      .fill(localActors.outsider.email);
    await main.getByLabel("Password").fill(localTestPassword());
    await main.getByRole("button", { name: "Login", exact: true }).click();
    await expect(page).toHaveURL(path);
    await page
      .getByRole("button", { name: "Accept Invitation", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: `Welcome to ${name}!`, exact: true }),
    ).toBeVisible();
    const accepted = await admin
      .from("organization_invitations")
      .select("status, accepted_by")
      .eq("id", invitationId)
      .single();
    expect(accepted.error).toBeNull();
    expect(accepted.data?.status).toBe("accepted");
    const membership = await admin
      .from("organization_members")
      .select("role, status")
      .eq("organization_id", organizationId)
      .eq("user_id", accepted.data!.accepted_by)
      .single();
    expect(membership.error).toBeNull();
    expect(membership.data).toEqual({ role: "staff", status: "active" });
  } finally {
    const { error: memberError } = await admin
      .from("organization_members")
      .delete()
      .eq("organization_id", organizationId);
    expect(
      memberError,
      "Remove only the isolated invitation memberships",
    ).toBeNull();
    const { error } = await admin
      .from("organizations")
      .delete()
      .eq("id", organizationId);
    expect(error, "Remove only the isolated invitation fixture").toBeNull();
  }
});
