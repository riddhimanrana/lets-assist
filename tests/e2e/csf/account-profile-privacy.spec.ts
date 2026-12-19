import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { withLocalClub } from "./organization-fixture";
import {
  expectNoHorizontalOverflow,
  localTestPassword,
  loginWithEmail,
} from "./helpers";

test("profile edits keep their name, visitor preview agrees with a signed-out reader, and private shifts stay private", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  const { admin } = await loadCsfFeedFixture();
  const suffix = randomUUID().slice(0, 8);
  const email = `profile.${suffix}@local.test`;
  const username = "river-" + suffix;
  const profilePath = "/profile/" + username;
  const account = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: {
      full_name: "Original Name",
      username: "orig" + suffix,
      has_completed_onboarding: true,
      has_completed_intro_tour: true,
    },
  });
  const userId = account.data.user?.id;
  if (!userId || account.error)
    throw Error("Could not prepare local volunteer");
  const visitor = await browser.newPage({
    viewport: { width: 320, height: 760 },
  });
  const read = async () => {
    const r = await admin
      .from("profiles")
      .select("username,full_name,phone,profile_visibility")
      .eq("id", userId)
      .single();
    if (r.error || !r.data) throw Error("Cannot read fictional profile");
    return r.data;
  };
  try {
    await withLocalClub(async ({ id, projectIds }) => {
      const [shared, internal, unlisted] = projectIds;
      const member = await admin.from("organization_members").insert({
        user_id: userId,
        organization_id: id,
        status: "active",
        role: "member",
        is_visible: true,
      });
      expect(member.error).toBeNull();
      const privateProfile = await admin
        .from("profiles")
        .update({ profile_visibility: "private", phone: "2025550116" })
        .eq("id", userId);
      expect(privateProfile.error).toBeNull();
      const projects = await admin
        .from("projects")
        .update({
          status: "completed",
          show_attendees_publicly: true,
          schedule: {
            oneTime: {
              date: "2025-09-06",
              startTime: "09:00",
              endTime: "11:00",
              volunteers: 8,
            },
          },
        })
        .eq("organization_id", id)
        .in("id", projectIds);
      expect(projects.error).toBeNull();
      const hidden = await admin
        .from("projects")
        .update({ creator_id: userId })
        .eq("id", unlisted);
      expect(hidden.error).toBeNull();
      const signupId = randomUUID();
      const start = "2025-09-06T16:00:00.000Z";
      const end = "2025-09-06T17:05:00.000Z";
      const rows = projectIds.map((project_id) => ({
        id: project_id === shared ? signupId : randomUUID(),
        project_id,
        user_id: userId,
        schedule_id: "oneTime",
        status: project_id === internal ? "rejected" : "attended",
        check_in_time: project_id === internal ? null : start,
        check_out_time: project_id === internal ? null : end,
      }));
      const signups = await admin.from("project_signups").insert(rows);
      expect(signups.error).toBeNull();
      try {
        const award = await admin.from("certificates").insert({
          user_id: userId,
          project_id: shared,
          signup_id: signupId,
          schedule_id: "oneTime",
          type: "verified",
          event_start: start,
          event_end: end,
          is_certified: true,
          check_in_method: "manual",
          project_title: "Pantry restock",
        });
        expect(award.error).toBeNull();
        await page.setViewportSize({ width: 320, height: 760 });
        await loginWithEmail(page, email, "/account/profile");
        const main = page.getByRole("main");
        const name = main.getByRole("textbox", { name: "Full name" });
        const everyone = main.getByRole("radio", {
          name: "Public",
          exact: true,
        });
        const organizationOnly = main.getByRole("radio", {
          name: "My organizations",
          exact: true,
        });
        const justMe = main.getByRole("radio", {
          name: "Private",
          exact: true,
        });
        const saveAudience = main.getByRole("button", {
          name: "Save visibility",
          exact: true,
        });
        const listing = main.getByRole("switch", {
          name: /public listing for Riverside Service Club/i,
        });
        await expect(name).toHaveValue("Original Name");
        await expect(listing).toBeDisabled();
        await expect(listing).not.toBeChecked();
        await name.fill("River Volunteer");
        await main
          .getByRole("textbox", { name: "Username", exact: true })
          .fill(username);
        await main.getByRole("textbox", { name: /Phone number/ }).clear();
        await main.getByRole("button", { name: "Save changes" }).click();
        const info = { username, full_name: "River Volunteer", phone: null };
        await expect
          .poll(read)
          .toMatchObject({ ...info, profile_visibility: "private" });
        const preview = main.getByRole("link", { name: "View as visitor" });
        await expect(preview).toHaveAttribute(
          "href",
          profilePath + "?view=public",
        );
        await preview.click();
        await expect(main.getByText("Your profile isn’t public")).toBeVisible();
        await expect(main.getByText("River Volunteer")).toHaveCount(0);
        await main.getByRole("link", { name: "Privacy settings" }).click();
        await expect(name).toHaveValue(info.full_name);
        await name.fill("Unfinished change");
        await expect(justMe).toBeChecked();
        await justMe.focus();
        await justMe.press("ArrowDown");
        await expect(organizationOnly).toBeChecked();
        await expect(saveAudience).toBeEnabled();
        expect((await read())?.profile_visibility).toBe("private");
        await everyone.click();
        await expect(everyone).toBeChecked();
        expect((await read())?.profile_visibility).toBe("private");
        await saveAudience.click();
        await expect(saveAudience).toBeDisabled();
        await expect
          .poll(read)
          .toMatchObject({ ...info, profile_visibility: "public" });
        await expect(name).toHaveValue("Unfinished change");
        await expectNoHorizontalOverflow(page);
        await preview.click();
        await expect(main.getByText("Viewing as a visitor")).toBeVisible();
        await expect(
          main.getByRole("region", { name: "Attended projects" }),
        ).toContainText("1h 5m");
        await expect(main.getByText("Pantry restock")).toBeVisible();
        await expect(main.getByText("Unlisted supply pickup")).toHaveCount(0);
        await expect(main.getByText("Riverside Service Club")).toHaveCount(0);
        await expectNoHorizontalOverflow(page);
        await main.getByRole("link", { name: "Your full profile" }).click();
        await expect(
          main.getByRole("region", { name: "Created projects" }),
        ).toContainText("Unlisted supply pickup");
        await expect(
          main.getByRole("region", { name: "Attended projects" }),
        ).toContainText("Unlisted supply pickup");
        await expect(main.getByText("Member welcome table")).toHaveCount(0);
        await expect(main.getByText("Riverside Service Club")).toBeVisible();
        await expectNoHorizontalOverflow(page);
        const url = new URL(profilePath, page.url()).href;
        await visitor.goto(url);
        const publicPage = visitor.getByRole("main");
        await expect(publicPage.getByText(info.full_name)).toBeVisible();
        await expect(publicPage.getByText("Pantry restock")).toBeVisible();
        await expect(
          publicPage.getByText("1h 5m", { exact: true }),
        ).toBeVisible();
        expect(await visitor.content()).not.toMatch(
          /Unlisted supply pickup|Riverside Service Club|2025550116|Unfinished change/,
        );
        await expectNoHorizontalOverflow(visitor);
        expect(
          (
            await admin
              .from("projects")
              .update({ show_attendees_publicly: false })
              .eq("id", shared)
          ).error,
        ).toBeNull();
        await visitor.reload();
        await expect(publicPage.getByText("No public activity")).toBeVisible();
        expect(await visitor.content()).not.toMatch(/Pantry restock|1h 5m/);
        expect(
          (
            await admin
              .from("organizations")
              .update({ show_members_publicly: true })
              .eq("id", id)
          ).error,
        ).toBeNull();
        await page.goto("/account/profile");
        await expect(listing).toBeEnabled();
        await expect(listing).not.toBeChecked();
        await visitor.reload();
        await expect(publicPage.getByText("No public activity")).toBeVisible();
        await listing.click();
        await expect(listing).toBeChecked();
        await expect(listing).toBeEnabled();
        await visitor.reload();
        await expect(
          publicPage.getByText("Riverside Service Club"),
        ).toBeVisible();
        await expectNoHorizontalOverflow(visitor);
        expect(
          (
            await admin
              .from("organizations")
              .update({ show_members_publicly: false })
              .eq("id", id)
          ).error,
        ).toBeNull();
        await page.reload();
        await expect(listing).toBeChecked();
        await expect(listing).toBeEnabled();
        await listing.click();
        await expect(listing).not.toBeChecked();
        await expect(listing).toBeDisabled();
        expect(
          (
            await admin
              .from("organizations")
              .update({ show_members_publicly: true })
              .eq("id", id)
          ).error,
        ).toBeNull();
        await visitor.reload();
        await expect(publicPage.getByText("No public activity")).toBeVisible();
        const access = await admin
          .from("organization_members")
          .select("status,role,is_visible,public_listing_enabled")
          .eq("organization_id", id)
          .eq("user_id", userId)
          .single();
        expect(access.data).toEqual({
          status: "active",
          role: "member",
          is_visible: true,
          public_listing_enabled: false,
        });
        await expect(everyone).toBeChecked();
        await organizationOnly.click();
        await saveAudience.click();
        await expect
          .poll(read)
          .toMatchObject({ ...info, profile_visibility: "organization_only" });
        await visitor.reload();
        expect(await visitor.content()).not.toContain(info.full_name);
        await page.reload();
        await expect(organizationOnly).toBeChecked();
        await justMe.click();
        await saveAudience.click();
        await expect(justMe).toBeChecked();
        await expect
          .poll(read)
          .toMatchObject({ ...info, profile_visibility: "private" });
        await visitor.reload();
        await expect(publicPage.getByText(info.full_name)).toHaveCount(0);
        expect(await visitor.content()).not.toContain(info.full_name);
      } finally {
        const awards = await admin
          .from("certificates")
          .delete()
          .eq("user_id", userId)
          .eq("signup_id", signupId);
        const remove = await admin
          .from("project_signups")
          .delete()
          .eq("user_id", userId)
          .in("project_id", projectIds);
        expect([awards.error?.code, remove.error?.code]).toEqual([
          undefined,
          undefined,
        ]);
      }
    });
  } finally {
    await visitor.close();
    const removed = await admin.auth.admin.deleteUser(userId);
    expect(removed.error?.code).toBeUndefined();
  }
});
