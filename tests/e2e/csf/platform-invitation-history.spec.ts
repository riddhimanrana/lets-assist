import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, loginAs } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("invitation history searches beyond a page and only cancels open links after review", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  await withLocalClub(async ({ id, path }) => {
    const pending = ["search_one@local.test", "search_two@local.test"];
    const accepted = "search_accepted@local.test";
    const rows = [
      ...pending,
      accepted,
      "searchZother@local.test",
      ...Array.from({ length: 11 }, (_, i) => `new${i}@local.test`),
    ].map((email, index) => ({
      organization_id: id,
      email,
      role: "member",
      status: email === accepted ? "accepted" : "pending",
      invited_phone: "0000000000",
      invited_profile_data: { notes: "private fixture" },
      email_delivery_status: index === 0 ? "pending" : "sent",
      last_email_attempt_at: new Date(Date.now() - 1_000).toISOString(),
      created_at: new Date(Date.now() - (20 - index) * 60000).toISOString(),
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    }));
    const { error } = await admin.from("organization_invitations").insert(rows);
    expect(error).toBeNull();

    await page.setViewportSize({ width: 360, height: 800 });
    await loginAs(page, "admin", path + "/settings?section=invitations");
    const list = page.getByRole("list", { name: "Invitations", exact: true });
    const search = page.getByRole("searchbox", {
      name: "Search invitations by email",
    });
    await expect(list.getByRole("listitem")).toHaveCount(10);
    await expect(list).not.toContainText(pending[0]);
    await search.fill("search_");
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).toContainText(pending[0]);
    await expect(list).toContainText("Email unconfirmed");
    await expect(list).toContainText("Accepted for sending");
    await list
      .getByRole("button", { name: "Actions for " + pending[0] })
      .click();
    await expect(page.getByRole("menuitem", { name: /Resend/ })).toHaveCount(0);
    await page
      .getByRole("menuitem", { name: "Cancel invitation", exact: true })
      .click();
    const confirmation = page.getByRole("alertdialog");
    await expect(confirmation).toContainText(pending[0]);
    await confirmation.getByRole("button", { name: "Go back" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expectNoHorizontalOverflow(page);

    await page.getByRole("combobox", { name: "Filter by status" }).click();
    await page
      .getByRole("option", { name: "All statuses", exact: true })
      .click();
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(list).toContainText(accepted);
    await expect(
      list.getByRole("button", { name: "Actions for " + accepted }),
    ).toHaveCount(0);
    await page
      .getByRole("checkbox", { name: "Select open invitations on this page" })
      .click();
    await page.getByRole("button", { name: "Cancel selected" }).click();
    await expect(confirmation).toContainText("Cancel 2 invitations?");
    await confirmation
      .getByRole("button", { name: "Cancel invitations", exact: true })
      .click();
    await expect(
      page.getByText("2 invitations cancelled.", { exact: true }),
    ).toBeVisible();
    await expect(list.getByText("cancelled", { exact: true })).toHaveCount(2);
    await expect(search).toHaveValue("search_");
    await expectNoHorizontalOverflow(page);

    const receipt = await admin
      .from("organization_invitations")
      .select("email,status")
      .eq("organization_id", id);
    expect(receipt.error).toBeNull();
    expect(receipt.data).toHaveLength(rows.length);
    for (const row of receipt.data ?? []) {
      expect(row.status).toBe(
        row.email === accepted
          ? "accepted"
          : pending.includes(row.email)
            ? "cancelled"
            : "pending",
      );
    }
  });
});
