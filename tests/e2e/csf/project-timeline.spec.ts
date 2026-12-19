import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, localActors, loginAs } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test.use({
  timezoneId: "Asia/Tokyo",
  locale: "en-US",
  contextOptions: { reducedMotion: "reduce" },
});

test("organizers can review older attendance, filter a Pacific schedule and return by keyboard", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const { data: member } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (!member) throw new Error("Missing local volunteer.");
  await withLocalClub(async ({ id, projectIds }) => {
    const projectId = projectIds[0];
    const slot = { startTime: "09:00", endTime: "11:00", volunteers: 5 };
    const update = await admin
      .from("projects")
      .update({
        event_type: "multiDay",
        status: "in-progress",
        require_login: true,
        schedule: {
          multiDay: [
            {
              date: "2020-01-09",
              slots: [{ ...slot, name: "Sort donations" }],
            },
            {
              date: "2090-07-09",
              slots: [{ ...slot, name: "Welcome new volunteers" }],
            },
          ],
        },
      })
      .eq("id", projectId)
      .eq("organization_id", id);
    expect(update.error).toBeNull();
    const inserted = await admin.from("project_signups").insert({
      project_id: projectId,
      user_id: member.id,
      schedule_id: "2020-01-09-0-0",
      status: "attended",
      check_in_time: "2020-01-09T17:00:00Z",
      check_out_time: "2020-01-09T19:00:00Z",
    });
    expect(inserted.error).toBeNull();
    try {
      await page.setViewportSize({ width: 320, height: 740 });
      const projectPath = "/projects/" + projectId;
      await loginAs(page, "admin", projectPath);
      const dashboard = page.getByRole("region", { name: "Project dashboard" });
      await expect(dashboard.getByText("Between shifts")).toBeVisible();
      await expect(
        dashboard.getByRole("link", { name: "Manage hours", exact: true }),
      ).toHaveAttribute("href", projectPath + "/hours");
      await expect(dashboard.getByText(/unpublished hours/)).toBeVisible();
      await expect(
        dashboard.getByText("Event in progress", { exact: true }),
      ).toHaveCount(0);
      const timeline = dashboard.getByRole("button", {
        name: "Timeline",
        exact: true,
      });
      await expect(timeline).toBeEnabled();
      await timeline.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Project timeline" });
      await expect(dialog).toContainText("America/Los Angeles");
      await expect(
        dialog.getByRole("heading", { name: "Sort donations" }),
      ).toBeVisible();
      await expect(
        dialog.getByText("Review hours", { exact: true }),
      ).toBeVisible();
      await expect(dialog.getByText(/2020.*PST/)).toBeVisible();
      await expect(dialog.getByText(/2090.*PDT/).first()).toBeVisible();
      await expect
        .poll(() =>
          dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
        )
        .toBeLessThanOrEqual(1);
      await dialog.getByLabel("Filter by day").selectOption("2090-07-09");
      await expect(
        dialog.getByRole("heading", { name: "Welcome new volunteers" }),
      ).toBeVisible();
      await expect(dialog.getByText("Sort donations")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(timeline).toBeFocused();
      await expectNoHorizontalOverflow(page);
      await page.context().clearCookies();
      await loginAs(page, "member", projectPath);
      await expect(
        page.getByRole("button", { name: "Timeline", exact: true }),
      ).toHaveCount(0);
      await expect(page.getByText("Awaiting publication")).toBeVisible();
      await expect(
        page.getByText(/finalized within 48 hours|Processing time remaining/),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
    } finally {
      const removed = await admin
        .from("project_signups")
        .delete()
        .eq("project_id", projectId);
      expect(removed.error).toBeNull();
    }
  });
});
