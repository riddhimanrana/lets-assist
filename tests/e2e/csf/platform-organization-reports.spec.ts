import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { parseCsv } from "../../../lib/certificates/csv";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { loginAs, localActors, expectNoHorizontalOverflow } from "./helpers";
import { withLocalClub } from "./organization-fixture";

test("public impact excludes internal and pending hours while activity reports export the selected months", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { admin } = await loadCsfFeedFixture();
  const person = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (!person.data || person.error) throw Error("Missing fictional volunteer");
  const userId = person.data.id;
  const day = 86400000;
  const month = new Date();
  const start = new Date(
    Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 2, 12, 17),
  );
  const end = new Date(start.getTime() + 2 * 3600000);
  await withLocalClub(async ({ id, path, projectIds }) => {
    const ready = await admin
      .from("projects")
      .update({
        status: "completed",
        schedule: {
          oneTime: {
            date: start.toISOString().slice(0, 10),
            startTime: "09:00",
            endTime: "11:00",
            volunteers: 8,
          },
        },
      })
      .eq("organization_id", id)
      .in("id", projectIds);
    expect(ready.error).toBeNull();
    const signups = projectIds.map((project_id) => ({
      id: randomUUID(),
      project_id,
      user_id: userId,
      schedule_id: "oneTime",
      status: "attended",
      check_in_time: start.toISOString(),
      check_out_time: end.toISOString(),
    }));
    const seeded = await admin.from("project_signups").insert(signups);
    expect(seeded.error).toBeNull();
    const awards = signups.slice(0, 2).map((signup, index) => ({
      id: randomUUID(),
      project_id: signup.project_id,
      signup_id: signup.id,
      user_id: userId,
      schedule_id: "oneTime",
      type: "verified",
      event_start: signup.check_in_time,
      event_end: signup.check_out_time,
      issued_at: new Date(
        start.getTime() + (index ? 32 : 1) * day,
      ).toISOString(),
      is_certified: true,
      check_in_method: "manual",
      project_title: index ? "Member welcome table" : "Pantry restock",
      credited_minutes: index ? 120 : 60,
    }));
    try {
      expect(
        (await admin.from("certificates").insert(awards)).error,
      ).toBeNull();
      await page.setViewportSize({ width: 320, height: 780 });
      await page.goto(path);
      const main = page.getByRole("main");
      const strip = main.locator('[data-slot="stat-strip"]');
      await expect(
        strip.getByText("Verified hours", { exact: true }),
      ).toBeVisible();
      await expect(strip.getByText("1.0h", { exact: true })).toBeVisible();
      await expect(
        strip.getByText("12 months · public projects"),
      ).toBeVisible();
      await expect(
        main.getByText("Member welcome table", { exact: true }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await loginAs(page, "admin", path + "?tab=reports");
      const exportMonths = main.getByRole("button", {
        name: "Export monthly CSV",
      });
      await expect(exportMonths).toBeEnabled();
      await expect(strip.getByText("3.0 verified hours")).toBeVisible();
      await expect(
        strip.getByText("5.0", { exact: true }).first(),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await main.getByText("View monthly totals").press("Enter");
      const table = main.getByRole("table", {
        name: "Monthly volunteer hours",
      });
      await expect(table.getByRole("row")).toHaveCount(13);
      await expectNoHorizontalOverflow(page);
      const downloaded = page.waitForEvent("download");
      await exportMonths.click();
      const file = await downloaded;
      const data = parseCsv(await readFile(await file.path(), "utf8"), {
        strict: true,
      });
      expect(data[0][0]).toBe("Month");
      expect(data).toHaveLength(13);
      expect(
        data
          .slice(1)
          .map((row) => Number(row[1]))
          .reduce((a, b) => a + b, 0),
      ).toBe(3);
      expect(
        data
          .slice(1)
          .map((row) => Number(row[2]))
          .reduce((a, b) => a + b, 0),
      ).toBe(2);
      await main.getByRole("combobox", { name: "Quick date range" }).click();
      await page
        .getByRole("option", { name: "This month", exact: true })
        .click();
      await expect(table.getByRole("row")).toHaveCount(2);
      await expect(main.getByText("No project hours yet")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.setViewportSize({ width: 1366, height: 810 });
      await main.getByRole("link", { name: "Project waivers" }).click();
      await expect(
        main.getByText("No published projects match these filters."),
      ).toBeVisible();
      await main.getByRole("checkbox", { name: "Requires a waiver" }).click();
      await expect(
        main.getByRole("link", { name: "Pantry restock" }),
      ).toBeVisible();
      await expectNoHorizontalOverflow(page);
    } finally {
      expect(
        (
          await admin
            .from("certificates")
            .delete()
            .in(
              "id",
              awards.map((a) => a.id),
            )
        ).error,
      ).toBeNull();
      expect(
        (
          await admin
            .from("project_signups")
            .delete()
            .in(
              "id",
              signups.map((s) => s.id),
            )
        ).error,
      ).toBeNull();
    }
  });
});
