import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import {
  expectNoHorizontalOverflow,
  localActors,
  localTestPassword,
} from "./helpers";
import { withLocalClub } from "./organization-fixture";

type Club = Parameters<Parameters<typeof withLocalClub>[0]>[0];
type Account = { id: string; email: string };

async function withInvitee(
  page: Page,
  check: (args: {
    club: Club;
    admin: SupabaseClient;
    account: Account;
    organizer: string;
    memberships: () => Promise<{ role: string; status: string }[]>;
  }) => Promise<void>,
) {
  await page.setViewportSize({ width: 320, height: 790 });
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const email = `invite.${randomUUID()}@local.test`;
  const result = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: { full_name: "Local volunteer" },
  });
  const id = result.data.user?.id;
  if (!id || result.error) throw Error("Could not create a local invitee.");
  try {
    await withLocalClub(async (club) => {
      const { data: owner, error } = await admin
        .from("organization_members")
        .select("user_id")
        .eq("organization_id", club.id)
        .eq("role", "admin")
        .single();
      if (error || !owner) throw Error("The local organizer is missing.");
      const memberships = async () => {
        const { data, error } = await admin
          .from("organization_members")
          .select("role,status")
          .eq("organization_id", club.id)
          .eq("user_id", id);
        if (error || !data) throw Error("Could not read local membership.");
        return data;
      };
      await check({
        club,
        admin,
        account: { id, email },
        organizer: owner.user_id,
        memberships,
      });
    });
  } finally {
    expect(
      (await admin.auth.admin.deleteUser(id)).error,
      "Remove the local invitee",
    ).toBeNull();
  }
}

async function login(page: Page, email: string, preFilled = false) {
  const main = page.getByRole("main");
  await expect(main.locator('form[data-hydrated="true"]')).toBeVisible();
  await expect(
    main.getByText("Secure check ready", { exact: true }),
  ).toBeVisible();
  const address = main.getByRole("textbox", { name: "Email" });
  if (preFilled) await expect(address).toHaveValue(email);
  else await address.fill(email);
  await main.getByLabel("Password", { exact: true }).fill(localTestPassword());
  await main.getByRole("button", { name: "Login", exact: true }).click();
}

test.describe("organization invitation review", () => {
  test.setTimeout(120_000);

  test("a recipient switches account forms, returns to a scoped invitation and accepts once", async ({
    page,
  }) => {
    await withInvitee(
      page,
      async ({ club, admin, account, organizer, memberships }) => {
        const token = randomUUID();
        const { error } = await admin.from("organization_invitations").insert({
          token,
          email: account.email,
          organization_id: club.id,
          role: "member",
          invited_by: organizer,
          invited_full_name: "Fictional imported name",
          invited_phone: "5550100879",
          invited_profile_data: { private_note: "synthetic-contact-marker" },
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        });
        expect(error).toBeNull();
        const review = "/organization/join/invite?token=" + token;
        const main = page.getByRole("main");
        await page.goto(review);
        const signup = main.getByRole("link", { name: "Sign up", exact: true });
        await expect(signup).toBeVisible();
        await expect(signup).not.toHaveAttribute(
          "href",
          /email=|member_token=/,
        );
        await signup.click();
        await expect(
          main.getByText("Sign up to review your organization invitation"),
        ).toBeVisible();
        await expect(main.getByLabel("Full name")).toHaveValue("");
        await expect(main.getByLabel("Phone number (optional)")).toHaveValue(
          "",
        );
        await expect(main.getByLabel("Email", { exact: true })).toHaveValue(
          account.email,
        );
        expect(await page.content()).not.toMatch(
          /Fictional imported name|5550100879|synthetic-contact-marker/,
        );
        await expectNoHorizontalOverflow(page);
        const loginLink = main.getByRole("link", {
          name: "Login",
          exact: true,
        });
        await expect(loginLink).not.toHaveAttribute("href", /email=/);
        await loginLink.click();
        await expect(
          main.getByText("Sign in to review your organization invitation"),
        ).toBeVisible();
        await login(page, account.email, true);
        const accept = main.getByRole("button", { name: "Accept Invitation" });
        await expect(accept).toBeVisible();
        expect(await memberships()).toEqual([]);
        await expectNoHorizontalOverflow(page);
        await accept.click();
        await expect
          .poll(memberships)
          .toEqual([{ role: "member", status: "active" }]);
        await expect
          .poll(async () => {
            const { data } = await admin
              .from("profiles")
              .select("phone")
              .eq("id", account.id)
              .single();
            return data?.phone;
          })
          .toBe("5550100879");
        await page.goto(review);
        await expect(
          main.getByText("Invitation Not Found", { exact: true }),
        ).toBeVisible();
        expect(await memberships()).toEqual([
          { role: "member", status: "active" },
        ]);
        await page.context().clearCookies();
        await page.goto("/signup?invite_token=" + token);
        await expect(main.getByLabel("Email", { exact: true })).toHaveValue("");
        expect(await page.content()).not.toContain(account.email);
      },
    );
  });

  for (const { title, failSignOut } of [
    {
      title:
        "a different signed-in account can switch locally and return to a private invitation review",
      failSignOut: false,
    },
    {
      title:
        "an unconfirmed sign-out preserves the invitation and allows the recipient to sign in",
      failSignOut: true,
    },
  ]) {
    test(title, async ({ page }) => {
      await withInvitee(
        page,
        async ({ club, admin, account, organizer, memberships }) => {
          const token = randomUUID();
          const review = "/organization/join/invite?token=" + token;
          const wrongEmail = localActors.outsider.email;
          const { error } = await admin
            .from("organization_invitations")
            .insert({
              token,
              email: account.email,
              organization_id: club.id,
              role: "member",
              invited_by: organizer,
              invited_full_name: "Private organizer import",
              invited_phone: "5550100877",
              invited_profile_data: { note: "local-preview-private" },
              expires_at: new Date(Date.now() + 86_400_000).toISOString(),
            });
          expect(error).toBeNull();
          const main = page.getByRole("main");
          const accept = main.getByRole("button", {
            name: "Accept Invitation",
          });
          await page.goto("/login");
          await login(page, wrongEmail);
          await page.waitForURL((url) => url.pathname === "/home");
          await page.goto(review);

          const switchAccount = main.getByRole("button", {
            name: "Switch account",
            exact: true,
          });
          await expect(switchAccount).toBeVisible();
          await expect(main.getByText("Invitation Not Found")).toHaveCount(0);
          await expect(accept).toHaveCount(0);
          await expect(main).toContainText(wrongEmail);
          await expect(main).toContainText(account.email);
          expect(await page.content()).not.toMatch(
            /Private organizer import|5550100877|local-preview-private/,
          );
          await expectNoHorizontalOverflow(page);

          const pending = async () => {
            const receipt = await admin
              .from("organization_invitations")
              .select("status,accepted_by")
              .eq("token", token)
              .single();
            expect(receipt.error).toBeNull();
            expect(receipt.data).toEqual({
              status: "pending",
              accepted_by: null,
            });
            expect(await memberships()).toEqual([]);
          };
          await pending();

          if (failSignOut) {
            await page.route(
              (url) => url.pathname === "/auth/v1/logout",
              (route) =>
                route.fulfill({
                  status: 400,
                  json: { message: "Fictional sign-out failure" },
                }),
              { times: 1 },
            );
          }
          const signOut = page.waitForRequest(
            (request) =>
              request.method() === "POST" &&
              new URL(request.url()).pathname === "/auth/v1/logout",
          );
          await switchAccount.focus();
          await switchAccount.press("Enter");
          expect(new URL((await signOut).url()).searchParams.get("scope")).toBe(
            "local",
          );
          if (failSignOut) {
            // Supabase clears the local session even when revocation is unconfirmed.
            await expect(
              main.getByText("We couldn’t confirm sign-out with the server."),
            ).toBeVisible();
            await expect(switchAccount).toHaveCount(0);
            await expect(accept).toHaveCount(0);
            await expect(main).not.toContainText(wrongEmail);
            await expectNoHorizontalOverflow(page);
            await pending();
            await main
              .getByRole("link", { name: "Sign in", exact: true })
              .click();
          }
          await page.waitForURL(
            (url) =>
              url.pathname === "/login" &&
              url.searchParams.get("invite_token") === token,
          );
          expect(new URL(page.url()).searchParams.has("email")).toBe(false);
          await login(page, account.email, true);
          await expect(accept).toBeVisible();
          await expect(switchAccount).toHaveCount(0);
          expect(new URL(page.url()).searchParams.get("token")).toBe(token);
          await pending();
          await accept.click();
          await expect
            .poll(memberships)
            .toEqual([{ role: "member", status: "active" }]);
          const accepted = await admin
            .from("organization_invitations")
            .select("status,accepted_by")
            .eq("token", token)
            .single();
          expect(accepted.error).toBeNull();
          expect(accepted.data).toEqual({
            status: "accepted",
            accepted_by: account.id,
          });
        },
      );
    });
  }

  test("an expired or canceled link never pre-fills an address or profile", async ({
    page,
  }) => {
    await withInvitee(page, async ({ club, admin, account, memberships }) => {
      const token = randomUUID();
      const { error } = await admin.from("organization_invitations").insert({
        token,
        organization_id: club.id,
        email: account.email,
        role: "staff",
        invited_full_name: "Private invitation fixture",
        invited_phone: "5550100999",
        expires_at: new Date(Date.now() - 60_000).toISOString(),
      });
      expect(error).toBeNull();
      for (const kind of ["expired", "cancelled"]) {
        if (kind === "cancelled") {
          expect(
            (
              await admin
                .from("organization_invitations")
                .update({
                  status: kind,
                  expires_at: new Date(Date.now() + 86_400_000).toISOString(),
                })
                .eq("token", token)
            ).error,
          ).toBeNull();
        }
        await page.goto("/organization/join/invite?token=" + token);
        await expect(
          page.getByRole("heading", { name: "Invitation Not Found" }),
        ).toBeVisible();
        expect(await page.content()).not.toContain(account.email);
        await page.goto("/signup?member_token=" + token);
        await expect(
          page.getByRole("main").getByLabel("Email", { exact: true }),
        ).toHaveValue("");
        const html = await page.content();
        expect(html).not.toContain(account.email);
        expect(html).not.toMatch(/Private invitation fixture|5550100999/);
      }
      expect(await memberships()).toEqual([]);
    });
  });

  test("staff access needs explicit review and survives only a current link for the same actor", async ({
    page,
  }) => {
    await withInvitee(
      page,
      async ({ club, admin, account, organizer, memberships }) => {
        const org = club.path.split("/").at(-1)!;
        async function issue() {
          const { data, error } = await admin.rpc(
            "manage_organization_staff_invite",
            {
              p_actor: organizer,
              p_organization: club.id,
              p_operation: "generate",
              p_expires_days: 7,
            },
          );
          if (error || !data?.token)
            throw Error("Local staff link unavailable.");
          return data.token as string;
        }
        const legacyLink = (token: string) =>
          "/signup?" + new URLSearchParams({ staff_token: token, org });
        const token = await issue();
        await page.goto(
          "/login?" + new URLSearchParams({ staff_token: token, org }),
        );
        const main = page.getByRole("main");
        await expect(
          main.getByText("Sign in to review your staff invitation"),
        ).toBeVisible();
        await login(page, account.email);
        const accept = main.getByRole("button", {
          name: "Accept staff invitation",
          exact: true,
        });
        await expect(accept).toBeVisible();
        await expect(
          main.getByText(account.email, { exact: false }),
        ).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await page.reload();
        await expect(accept).toBeVisible();
        expect(await memberships()).toEqual([]);
        const rotated = await issue();
        await accept.click();
        await expect(
          main.getByRole("heading", { name: "Staff invitation unavailable" }),
        ).toBeVisible();
        expect(await memberships()).toEqual([]);
        await page.goto(legacyLink(rotated));
        await expect(accept).toBeVisible();
        // The old review must not apply to a different account in the same browser.
        await page.context().clearCookies();
        const other = await page.context().newPage();
        await other.goto("/login");
        await login(other, localActors.member.email);
        await other.waitForURL((url) => url.pathname === "/home");
        await other.close();
        await accept.click();
        await expect(
          main.getByText(localActors.member.email, { exact: false }),
        ).toBeVisible();
        expect(await memberships()).toEqual([]);
        const others = await admin
          .from("organization_members")
          .select("user_id")
          .eq("organization_id", club.id)
          .eq("role", "staff");
        expect(others.error).toBeNull();
        expect(others.data).toEqual([]);
        await page.context().clearCookies();
        await page.goto(
          "/login?" + new URLSearchParams({ staff_token: rotated, org }),
        );
        await login(page, account.email);
        await expect(accept).toBeVisible();
        await accept.click();
        await expect
          .poll(memberships)
          .toEqual([{ role: "staff", status: "active" }]);
        await page.waitForURL((url) => url.pathname === club.path);
        await page.goto(legacyLink(rotated));
        expect(await memberships()).toEqual([
          { role: "staff", status: "active" },
        ]);
      },
    );
  });
});
