import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, localActors, loginAs } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("a volunteer sees their own shift and a creator sees all signups beyond the API cap", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const { data: member, error } = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (error || !member) throw new Error("Missing fictional volunteer.");
  await withLocalClub(async ({ id, projectIds }) => {
    const projectId = projectIds[0];
    const slot = { startTime: "10:00", endTime: "11:00", volunteers: 2000 };
    const updated = await admin
      .from("projects")
      .update({
        event_type: "multiDay",
        schedule: {
          multiDay: [
            { date: "2090-02-01", slots: [{ ...slot, name: "Packing" }] },
            { date: "2090-02-03", slots: [{ ...slot, name: "Welcome table" }] },
          ],
        },
      })
      .eq("id", projectId)
      .eq("organization_id", id)
      .select("creator_id")
      .single();
    if (updated.error || !updated.data)
      throw new Error("Could not set local test schedule.");
    const owner = updated.data.creator_id;
    const rows = Array.from({ length: 1007 }, (_, index) => ({
      project_id: projectId,
      user_id: owner,
      schedule_id: "2090-02-01-0-0",
      status:
        index < 1001
          ? "approved"
          : index < 1004
            ? "pending"
            : index < 1006
              ? "cancelled"
              : "rejected",
    }));
    rows.push({
      project_id: projectId,
      user_id: member.id,
      schedule_id: "2090-02-03-1-0",
      status: "approved",
    });
    try {
      for (let begin = 0; begin < rows.length; begin += 250) {
        const inserted = await admin
          .from("project_signups")
          .insert(rows.slice(begin, begin + 250));
        expect(inserted.error).toBeNull();
      }
      // A former admin may still volunteer, but cannot reach organizer tools.
      const stale = await admin.from("organization_members").insert({
        organization_id: id,
        user_id: member.id,
        role: "admin",
        status: "inactive",
      });
      expect(stale.error).toBeNull();
      await page.setViewportSize({ width: 320, height: 740 });
      await loginAs(page, "member", "/projects?tab=volunteering");
      const volunteer = page.getByRole("searchbox", {
        name: "Search your shifts",
      });
      await volunteer.fill("Welcome table");
      const link = page.locator('a[href="/projects/' + projectId + '"]');
      await expect(link).toContainText("Welcome table");
      await expect(link).toContainText("Feb 3, 2090");
      await expect(link).not.toContainText("Packing");
      await expect(link).toContainText("Riverside Service Club");
      await expect(link).toContainText("Signed up");
      await expect(
        page.getByRole("link", { name: "Signups for Pantry restock" }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await page.goto("/projects/" + projectId + "/signups");
      // A signed-up volunteer can see their organizer’s contact. They
      // must be redirected there without the private roster or its tools.
      await expect(page).toHaveURL(new RegExp("/projects/" + projectId + "$"));
      await expect(
        page.getByRole("table", { name: "Volunteer signups" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Contact volunteers" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("switch", { name: "Pause signups" }),
      ).toHaveCount(0);
      await page.context().clearCookies();
      await loginAs(page, "admin", "/projects?tab=created");
      const created = page.getByRole("searchbox", {
        name: "Search created projects",
      });
      await created.fill("Riverside");
      await expect(link).toContainText("1002 confirmed signups · 3 pending");
      await expect(link).not.toContainText("participated");
      await expect(
        page.getByRole("link", { name: "Signups for Pantry restock" }),
      ).toHaveAttribute("href", "/projects/" + projectId + "/signups");
      await expectNoHorizontalOverflow(page);
      await created.fill("definitely absent from results");
      await page.getByRole("button", { name: "Clear all filters" }).click();
      await expect(created).toHaveValue("");
      await page.getByRole("tab", { name: /^Volunteering for/ }).click();
      await expect(page).toHaveURL(/tab=volunteering/);
      await expect(link).toHaveCount(1);
      await expect(link).toContainText("Packing");
      await page.reload();
      await expect(
        page.getByRole("tab", { name: /^Volunteering for/ }),
      ).toHaveAttribute("aria-selected", "true");
      await expectNoHorizontalOverflow(page);

      await page.getByRole("tab", { name: /^Created/ }).click();
      await page
        .getByRole("link", { name: "Signups for Pantry restock" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Volunteer signups" }),
      ).toBeVisible();
      const count = page.getByText(/of 1008 signups/);
      await expect(count).toHaveText("1008 of 1008 signups · Page 1 of 26");
      await expect(page.locator("tbody tr")).toHaveCount(40);
      await expectNoHorizontalOverflow(page);
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(count).toContainText("Page 2 of 26");
      const contact = page.getByRole("button", { name: "Contact volunteers" });
      await contact.click();
      const dialog = page.getByRole("dialog", { name: "Contact volunteers" });
      await expect(dialog).toContainText(
        "2 unique recipients from 1008 matching signups",
      );
      const draft = dialog.getByRole("link", { name: "Open email draft" });
      await expect(draft).toHaveAttribute("href", /^mailto:\?bcc=/);
      const url = new URL((await draft.getAttribute("href"))!);
      expect(url.searchParams.get("bcc")?.split(",").sort()).toEqual(
        [localActors.admin.email, localActors.member.email].sort(),
      );
      await page.keyboard.press("Escape");
      await page
        .getByRole("combobox", { name: "Filter by signup status" })
        .selectOption("pending");
      await expect(count).toHaveText("3 of 1008 signups");
      await contact.click();
      await expect(dialog).toContainText("0 unique recipients");
      await expect(draft).toHaveCount(0);
      await dialog
        .getByRole("button", { name: "Close", exact: true })
        .first()
        .click();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await page
        .getByRole("combobox", { name: "Filter by shift" })
        .selectOption("shift:2090-02-03-1-0");
      await expect(count).toHaveText("1 of 1008 signups");
      await expect(
        page.getByRole("heading", { name: /Welcome table/ }),
      ).toContainText("Feb 3, 2090");
      await page.getByRole("button", { name: "Reject", exact: true }).click();
      await expect(page.getByRole("alertdialog")).toContainText(
        "Welcome table",
      );
      await page.getByRole("button", { name: "Keep signup" }).click();
      await contact.click();
      await expect(dialog).toContainText(
        "1 unique recipient from 1 matching signup",
      );
      await page.keyboard.press("Escape");
      const pause = page.getByRole("switch", { name: "Pause signups" });
      await pause.click();
      await expect(pause).toBeChecked();
      await expect(page.getByText("Signups are paused")).toBeVisible();
      await page.reload();
      await expect(pause).toBeChecked();
      await pause.click();
      await expect(pause).not.toBeChecked();
      await expect(page.getByText("Signups are paused")).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      await page
        .getByRole("searchbox", { name: "Search signups by name or email" })
        .fill(localActors.member.email);
      await expect(count).toHaveText("1 of 1008 signups");
      await expectNoHorizontalOverflow(page);
    } finally {
      const removed = await admin
        .from("project_signups")
        .delete()
        .eq("project_id", projectId);
      expect(
        removed.error,
        "Failed to remove fictional test signups.",
      ).toBeNull();
    }
  });
});
