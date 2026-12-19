import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { withLocalClub } from "./organization-fixture";
import {
  expectNoHorizontalOverflow,
  localTestPassword,
  loginWithEmail,
} from "./helpers";

test("saving one topic preserves a newer unsubscribe and lists separate event email controls", async ({
  page,
}) => {
  test.setTimeout(100_000);
  const { admin } = await loadCsfFeedFixture();
  const suffix = randomUUID().slice(0, 8);
  const email = "notices." + suffix + "@local.test";
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    password: localTestPassword(),
    user_metadata: {
      full_name: "Test Volunteer",
      username: "settings" + suffix,
      has_completed_onboarding: true,
      has_completed_intro_tour: true,
    },
  });
  const id = data.user?.id;
  if (!id || error) throw Error("Could not prepare local account");
  const change = async (patch: Record<string, boolean | null>) => {
    const saved = await admin
      .from("notification_settings")
      .update(patch)
      .eq("user_id", id)
      .select("user_id")
      .single();
    expect(saved.data?.user_id).toBe(id);
  };
  const read = async () =>
    (
      await admin
        .from("notification_settings")
        .select(
          "email_notifications,project_updates,organization_updates,feedback_requests,general",
        )
        .eq("user_id", id)
        .single()
    ).data;
  try {
    await withLocalClub(async ({ id: organizationId, path }) => {
      expect(
        (
          await admin.from("organization_members").insert({
            organization_id: organizationId,
            user_id: id,
            role: "member",
            status: "active",
          })
        ).error,
      ).toBeNull();
      await change({ project_updates: false, feedback_requests: null });
      await page.setViewportSize({ width: 320, height: 740 });
      await loginWithEmail(page, email, "/account/notifications");
      const main = page.getByRole("main");
      const topic = (name: string) =>
        main.getByRole("switch", { name, exact: true });
      const save = main.getByRole("button", { name: "Save changes" });
      const feedback = topic("Feedback requests");
      await expect(topic("Project updates")).not.toBeChecked();
      await expect(feedback).not.toBeChecked();
      await topic("General").click();
      await main.getByRole("button", { name: "Discard" }).click();
      await expect(topic("General")).toBeChecked();
      await expect(save).toBeDisabled();
      await topic("Project updates").click();
      await save.click();
      await expect(main.getByText("Notification settings saved")).toBeVisible();
      await expect
        .poll(read)
        .toMatchObject({ project_updates: true, feedback_requests: false });
      await feedback.click();
      await save.click();
      await expect.poll(read).toMatchObject({ feedback_requests: true });
      await expect(save).toBeDisabled();
      await change({ feedback_requests: false, email_notifications: false });
      await topic("Organization updates").click();
      await save.click();
      await expect.poll(read).toMatchObject({
        email_notifications: false,
        organization_updates: false,
        feedback_requests: false,
        project_updates: true,
        general: true,
      });
      await expect(topic("Email updates")).not.toBeChecked();
      await expect(feedback).not.toBeChecked();
      await expectNoHorizontalOverflow(page);
      const club = main.getByRole("link", {
        name: "Riverside Service Club event emails",
      });
      await expect(club).toHaveAttribute("href", path + "/email-preferences");
      await club.click();
      await expect(
        main.getByRole("heading", { name: "Event email preferences" }),
      ).toBeVisible();
      await expect(
        main.getByText("Riverside Service Club", { exact: true }),
      ).toBeVisible();
      const subscribe = main.getByRole("button", {
        name: "Subscribe to event emails",
      });
      const unsubscribe = main.getByRole("button", {
        name: "Unsubscribe",
        exact: true,
      });
      await expect(
        main.getByText(/pauses these emails while Email updates is off/),
      ).toBeVisible();
      await expect(main.getByText(email, { exact: true })).toBeVisible();
      await subscribe.click();
      await expect(main.getByText("You’re subscribed.")).toBeVisible();
      await expect.poll(read).toMatchObject({
        email_notifications: false,
        feedback_requests: false,
      });
      await expectNoHorizontalOverflow(page);
      await page.reload();
      await expect(unsubscribe).toBeEnabled();
      await change({ project_updates: false, email_notifications: true });
      await page.reload();
      await expect(
        main.getByText(/pauses these emails while Project updates is off/),
      ).toBeVisible();
      await unsubscribe.click();
      await expect(main.getByText("You’re unsubscribed.")).toBeVisible();
      await page.reload();
      await expect(subscribe).toBeEnabled();
      await main
        .getByRole("link", { name: "Review notification settings" })
        .click();
      await expect(topic("Project updates")).not.toBeChecked();
      await expect(topic("Email updates")).toBeChecked();
      await expectNoHorizontalOverflow(page);
    });
  } finally {
    expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
  }
});
