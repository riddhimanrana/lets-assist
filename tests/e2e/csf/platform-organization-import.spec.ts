import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { loginAs, localActors, expectNoHorizontalOverflow } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("a phone organizer reviews file eligibility, backs out safely and confirms exactly once", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  await withLocalClub(async ({ id, path }) => {
    const pending = await admin.from("organization_invitations").insert({
      organization_id: id,
      email: "pending@local.test",
      role: "member",
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    });
    expect(pending.error).toBeNull();
    const counts = async () => {
      const rows = await Promise.all(
        [
          "organization_contact_import_jobs",
          "organization_contact_import_rows",
          "organization_invitations",
        ].map((name) =>
          admin
            .from(name)
            .select("id", { head: true, count: "exact" })
            .eq("organization_id", id),
        ),
      );
      expect(rows.every((row) => !row.error)).toBe(true);
      return rows.map((row) => row.count);
    };
    expect(await counts()).toEqual([0, 0, 1]);
    await page.setViewportSize({ width: 360, height: 780 });
    await loginAs(page, "admin", path + "/settings?section=invitations");
    let submits = 0;
    // The preview uses the actual authenticated handler. No write request
    // can reach the application or an email service in this browser test.
    await page.route("**/api/organization/import-jobs", async (route) => {
      submits++;
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataBuffer()?.toString()).toContain(
        'name="reviewKey"',
      );
      await route.fulfill({
        json: {
          success: true,
          mode: "direct",
          directResult: {
            total: 1,
            successful: 1,
            failed: 0,
            results: [{ email: "new@local.test", success: true }],
          },
        },
      });
    });
    const open = page.getByRole("button", {
      name: "Import members",
      exact: true,
    });
    const dialog = page.getByRole("dialog");
    const review = async () => {
      await open.click();
      await dialog.getByRole("combobox", { name: "Invite as" }).click();
      await page.getByRole("option", { name: "Staff", exact: true }).click();
      await dialog.getByLabel("CSV or Excel file").setInputFiles({
        name: "a-long-fictional-list-of-people-for-todays-cleanup.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          [
            "Email,Full Name,Phone",
            "new@local.test,New Example,0000123",
            "NEW@local.test,Duplicate,",
            "invalid,Bad email,",
            localActors.admin.email + ",Member,",
            "pending@local.test,Already invited,",
          ].join("\n"),
        ),
      });
      const previewResponse = page.waitForResponse((response) =>
        response.url().endsWith("/api/organization/import-jobs/preview"),
      );
      await dialog.getByRole("button", { name: "Review file" }).click();
      const response = await previewResponse;
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      const payload = await response.json();
      expect(payload.review).toMatchObject({
        role: "staff",
        eligible: 1,
        existingMembers: 1,
        pendingInvitations: 1,
        includesExtraFields: true,
      });
      expect(JSON.stringify(payload)).not.toContain("0000123");
      expect(JSON.stringify(payload)).not.toContain(localActors.admin.email);
      await expect(
        dialog.getByText("Review invitations", { exact: true }),
      ).toBeVisible();
      await expect(dialog).toContainText("Riverside Service Club");
      await expect(dialog).toContainText("Staff can view member hours");
      await expect(dialog).toContainText("new@local.test");
      await expect(dialog).toContainText("No invitations have been sent");
      await dialog.getByText(/4 rows will be skipped/).click();
      await expect(dialog).toContainText("Duplicate email in uploaded file");
      await expect(dialog).toContainText("Invalid email format");
      await expect(dialog).toContainText("Already a member");
      await expect(dialog).toContainText("Already has a pending invitation");
      await expectNoHorizontalOverflow(page);
      expect(
        await dialog.evaluate(
          (node) => node.scrollWidth <= node.clientWidth + 1,
        ),
      ).toBe(true);
    };

    await review();
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await expect(dialog).toContainText("ready to review");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(submits).toBe(0);
    expect(await counts()).toEqual([0, 0, 1]);
    await review();
    await dialog
      .getByRole("button", { name: "Send 1 invitation", exact: true })
      .evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });
    await expect(dialog).toContainText("accepted for sending");
    expect(submits).toBe(1);
    await dialog.getByRole("button", { name: "Done" }).click();
    expect(await counts()).toEqual([0, 0, 1]);
  });
});
