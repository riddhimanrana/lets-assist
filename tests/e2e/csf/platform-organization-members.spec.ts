import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { parseCsv } from "../../../lib/certificates/csv";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { loginAs, localActors, expectNoHorizontalOverflow } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("an admin reviews role access, keeps a search in place and downloads the selected member scope", async ({
  page,
}) => {
  const { admin } = await loadCsfFeedFixture();
  const { data: people, error } = await admin
    .from("profiles")
    .select("id,email,username")
    .in("email", [
      localActors.member.email,
      localActors.activityCoordinator.email,
    ]);
  const active = people?.find(
    (person) => person.email === localActors.member.email,
  );
  const inactive = people?.find(
    (person) => person.email === localActors.activityCoordinator.email,
  );
  if (error || !active || !inactive)
    throw Error("Missing fictional membership fixtures.");

  await withLocalClub(async ({ id, path }) => {
    const insert = await admin.from("organization_members").insert([
      {
        organization_id: id,
        user_id: active.id,
        role: "member",
        status: "active",
        is_visible: true,
      },
      {
        organization_id: id,
        user_id: inactive.id,
        role: "member",
        status: "inactive",
        is_visible: true,
      },
    ]);
    expect(insert.error).toBeNull();
    await page.setViewportSize({ width: 360, height: 780 });
    await loginAs(page, "admin", path + "?tab=members");
    const list = page.getByRole("list", { name: "Members", exact: true });
    const search = page.getByRole("searchbox", { name: "Search members" });
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await search.fill(active.username || active.email);
    await expect(list.getByRole("listitem")).toHaveCount(1);
    const actions = list.getByRole("button", { name: /Actions for/ });
    await actions.click();
    await page
      .getByRole("menuitemradio", { name: "Admin", exact: true })
      .click();
    const review = page.getByRole("alertdialog");
    await expect(review).toContainText("export the member directory");
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(review).toHaveCount(0);
    await expect(list.getByText("Member", { exact: true })).toHaveCount(1);

    await actions.click();
    await page
      .getByRole("menuitemradio", { name: "Staff", exact: true })
      .click();
    await expect(review).toContainText("Staff can view member hours");
    await review.getByRole("button", { name: "Change role" }).click();
    await expect(list.getByText("Staff", { exact: true })).toBeVisible();
    await expect(search).toHaveValue(active.username || active.email);
    await expectNoHorizontalOverflow(page);
    const membership = await admin
      .from("organization_members")
      .select("role")
      .eq("organization_id", id)
      .eq("user_id", active.id)
      .single();
    expect(membership.data?.role).toBe("staff");

    await page.goto(path + "/settings?section=members");
    const exportButton = page.getByRole("button", {
      name: "Export CSV",
      exact: true,
    });
    async function download() {
      const event = page.waitForEvent("download");
      await exportButton.click();
      const file = await event;
      expect(file.suggestedFilename()).toMatch(
        /^organization-members-.*\.csv$/u,
      );
      const rows = parseCsv(await readFile(await file.path(), "utf8"), {
        strict: true,
      });
      await file.delete();
      return rows;
    }
    await expect(exportButton).toBeEnabled();
    const activeCsv = await download();
    expect(activeCsv).toHaveLength(3);
    expect(activeCsv.slice(1).every((row) => row[7] === "active")).toBe(true);
    expect(activeCsv.find((row) => row[1] === active.id)?.[2]).toBe("staff");
    await page
      .getByRole("switch", { name: "Include inactive members" })
      .click();
    const allCsv = await download();
    expect(allCsv).toHaveLength(4);
    expect(allCsv.filter((row) => row[7] === "inactive")).toHaveLength(1);
    await expect(
      page.getByText("Download started for 3 members."),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
