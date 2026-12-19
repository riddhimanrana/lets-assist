import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, localActors, loginAs } from "./helpers";

test("an organizer previews a template and resumes its editable shifts without changing publishers", async ({
  page,
}) => {
  const { admin, organizationId } = await loadCsfFeedFixture();
  const { data: owner, error } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.admin.email)
    .single();
  if (error || !owner) throw new Error("Missing fictional organizer.");
  await page.setViewportSize({ width: 375, height: 800 });
  let draftId: string | null = null;
  const title = page.locator("#title");
  const templates = page.getByRole("button", {
    name: "Templates",
    exact: true,
  });
  const picker = page.getByRole("dialog", { name: "Project templates" });
  try {
    await loginAs(page, "admin", `/projects/create?org=${organizationId}`);
    await expect(
      page.locator('main [contenteditable="true"]').first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await templates.press("Enter");
    await picker.getByRole("button", { name: /School fair/ }).click();
    await expect(picker.getByText("Day 2")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press("Escape");
    await expect(title).toHaveValue("");
    await expect(templates).toBeFocused();
    await templates.click();
    await picker.getByRole("button", { name: /Community food drive/ }).click();
    await expect(picker.getByText("Pack and load")).toBeVisible();
    await picker.getByRole("button", { name: "Use template" }).click();
    await expect(title).toHaveValue("Community food drive");
    await expect(title).toBeFocused();
    await expect(
      page.locator('main [contenteditable="true"]').first(),
    ).toContainText("Collect and sort pantry donations");
    await page.waitForURL((url) => Boolean(url.searchParams.get("draft")), {
      timeout: 20_000,
    });
    draftId = new URL(page.url()).searchParams.get("draft");
    if (!draftId) throw new Error("Autosave did not return a draft.");
    const result = await admin
      .from("project_drafts")
      .select("draft_data")
      .eq("id", draftId)
      .eq("user_id", owner.id)
      .single();
    expect(result.error).toBeNull();
    expect(result.data?.draft_data).toMatchObject({
      basicInfo: {
        title: "Community food drive",
        organizationId,
        location: "",
      },
      eventType: "sameDayMultiArea",
      visibility: "unlisted",
      requireLogin: true,
      schedule: {
        sameDayMultiArea: {
          date: "",
          overallStart: "08:00",
          overallEnd: "12:00",
          roles: [
            { name: "Set up tables", volunteers: 4 },
            { name: "Sort donations", volunteers: 10 },
            { name: "Pack and load", volunteers: 6 },
          ],
        },
      },
    });
    await page.reload();
    await expect(title).toHaveValue("Community food drive");
    await templates.click();
    await expect(picker).toBeVisible();
    await expect(
      picker.getByRole("button", { name: "Use template" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await title.fill("Food drive for our neighborhood");
    await expect(title).toHaveValue("Food drive for our neighborhood");
  } finally {
    draftId ??= new URL(page.url()).searchParams.get("draft");
    await page.goto("about:blank");
    if (draftId) {
      const cleanup = await admin
        .from("project_drafts")
        .delete()
        .eq("id", draftId)
        .eq("user_id", owner.id);
      expect(
        cleanup.error,
        "Could not remove the local template draft.",
      ).toBeNull();
    }
  }
});
