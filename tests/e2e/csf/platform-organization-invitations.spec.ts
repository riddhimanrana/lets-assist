import { randomInt, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { localTestPassword, loginWithEmail } from "./helpers";

for (const existingMember of [false, true]) {
  test(`organization invitation ${existingMember ? "promotes an existing member" : "joins a new staff member"}`, async ({
    page,
  }) => {
    const local = getCsfIsolatedSupabaseEnv();
    const admin = createClient(local.url, local.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const organizationId = randomUUID();
    const token = randomUUID();
    const email = `organization.invite.${randomUUID()}@local.test`;
    const username = `invite-audit-${randomUUID().slice(0, 8)}`;
    let userId: string | undefined;
    const check = (error: unknown) => expect(error).toBeNull();
    try {
      const user = await admin.auth.admin.createUser({
        email,
        password: localTestPassword(),
        email_confirm: true,
        user_metadata: { full_name: "Fictional invited volunteer" },
      });
      check(user.error);
      userId = user.data.user!.id;
      check(
        (
          await admin.from("organizations").insert({
            id: organizationId,
            name: "Fictional invitation audit",
            username,
            type: "school",
            join_code: String(randomInt(100000, 1000000)),
          })
        ).error,
      );
      if (existingMember) {
        check(
          (
            await admin.from("organization_members").insert({
              organization_id: organizationId,
              user_id: userId,
              role: "member",
              status: "active",
            })
          ).error,
        );
      }
      check(
        (
          await admin.from("organization_invitations").insert({
            organization_id: organizationId,
            email,
            role: "staff",
            token,
          })
        ).error,
      );
      await loginWithEmail(
        page,
        email,
        `/organization/join/invite?token=${token}`,
      );
      await page
        .getByRole("button", { name: "Accept Invitation", exact: true })
        .click();
      await expect(
        page.getByRole("heading", {
          name: "Welcome to Fictional invitation audit!",
        }),
      ).toBeVisible();
      await expect
        .poll(async () => {
          const result = await admin
            .from("organization_members")
            .select("role,status")
            .eq("organization_id", organizationId)
            .eq("user_id", userId!)
            .single();
          check(result.error);
          return result.data;
        })
        .toEqual({ role: "staff", status: "active" });
      const receipt = await admin
        .from("organization_invitations")
        .select("status,accepted_by")
        .eq("token", token)
        .single();
      check(receipt.error);
      expect(receipt.data).toEqual({ status: "accepted", accepted_by: userId });

      // A later invitation must not restore a membership deactivated by an admin.
      check(
        (
          await admin
            .from("organization_members")
            .update({ status: "inactive" })
            .eq("organization_id", organizationId)
            .eq("user_id", userId)
        ).error,
      );
      const nextToken = randomUUID();
      check(
        (
          await admin.from("organization_invitations").insert({
            organization_id: organizationId,
            email,
            role: "staff",
            token: nextToken,
          })
        ).error,
      );
      await page.goto(`/organization/join/invite?token=${nextToken}`);
      await page
        .getByRole("button", { name: "Accept Invitation", exact: true })
        .click();
      await expect(
        page.getByText(
          "Ask an organization administrator to restore your membership before accepting this invitation.",
        ),
      ).toBeVisible();
      const inactive = await admin
        .from("organization_members")
        .select("status")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .single();
      check(inactive.error);
      expect(inactive.data?.status).toBe("inactive");
    } finally {
      await page.close();
      check(
        (await admin.from("organizations").delete().eq("id", organizationId))
          .error,
      );
      if (userId) check((await admin.auth.admin.deleteUser(userId)).error);
    }
  });
}
