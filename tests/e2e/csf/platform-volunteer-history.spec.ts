import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { parseCsv } from "../../../lib/certificates/csv";
import {
  expectNoBrowserFailures,
  expectNoHorizontalOverflow,
  localActors,
  loginAs,
  watchBrowserFailures,
} from "./helpers";

test.use({
  timezoneId: "America/Los_Angeles",
  locale: "en-US",
  viewport: { width: 320, height: 800 },
});

test("service dates, credited time and a filtered second page agree across the list, printout and CSV", async ({
  page,
}) => {
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const accounts = await admin
    .from("profiles")
    .select("id,email")
    .in("email", [localActors.member.email, localActors.outsider.email]);
  const owner = accounts.data?.find(
    (row) => row.email === localActors.member.email,
  );
  const other = accounts.data?.find(
    (row) => row.email === localActors.outsider.email,
  );
  if (!owner || !other) throw Error("Missing fictional certificate actors");
  const tag = randomUUID().slice(0, 8);
  const rows = Array.from({ length: 29 }, (_, i) => {
    const actor = i === 28 ? other : owner;
    return {
      id: randomUUID(),
      user_id: actor.id,
      type: i === 0 ? "verified" : "self-reported",
      project_title:
        i === 0
          ? `=Awards, "${tag}"`
          : i === 28
            ? `Private record ${tag}`
            : `Shift ${String(i).padStart(2, "0")} ${tag}`,
      creator_name: "Fixture organizer",
      volunteer_name: "Volunteer fixture",
      volunteer_email: actor.email,
      project_location: "Community center",
      organization_name: i === 27 ? "Unrelated group" : `Café ${tag}`,
      is_certified: i === 0,
      check_in_method: i === 0 ? "manual" : "self_report",
      event_start: i === 26 ? "2026-03-09T15:30:00Z" : "2026-03-07T15:30:00Z",
      event_end: i === 26 ? "2026-03-09T17:30:00Z" : "2026-03-07T17:30:00Z",
      event_timezone: "Asia/Tokyo",
      credited_minutes: i === 0 ? 25 : 60,
      issued_at: "2026-04-02T00:00:00Z",
    };
  });
  const created = await admin.from("certificates").insert(rows);
  if (created.error)
    throw Error(
      "Could not seed the fictional hours record (" + created.error.code + ")",
    );
  try {
    const failures = watchBrowserFailures(page);
    await loginAs(page, "member", "/certificates");
    const main = page.getByRole("main");
    const search = main.getByRole("searchbox", { name: "Search certificates" });
    await expect(search).toBeVisible();
    await search.fill(`cafe ${tag}`);
    await main
      .getByRole("combobox", { name: "Filter by service date" })
      .selectOption("custom");
    await main.getByLabel("Start date", { exact: true }).fill("2026-03-08");
    await main.getByLabel("End date", { exact: true }).fill("2026-03-07");
    await expect(main.getByRole("alert")).toContainText("on or after");
    const downloadButton = main.getByRole("button", { name: "Export CSV" });
    await expect(downloadButton).toBeDisabled();
    await main.getByLabel("End date", { exact: true }).fill("2026-03-08");
    await main
      .getByRole("combobox", { name: "Sort certificates" })
      .selectOption("name");
    const list = main.getByRole("list", { name: "Volunteer service records" });
    await expect(list.getByRole("listitem")).toHaveCount(25);
    await expect(list.getByRole("link").first()).toHaveText(
      rows[0].project_title,
    );
    await expect(list.getByRole("listitem").first()).toContainText("25m");
    await expect(main.getByText("25h 25m", { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await page.evaluate(() => {
      window.print = () => window.dispatchEvent(new Event("beforeprint"));
    });
    await main.getByRole("button", { name: "Print", exact: true }).click();
    const print = page.locator("#volunteer-history-print");
    await expect(print.locator("tbody tr")).toHaveCount(26);
    const titles = await print
      .locator("tbody td:nth-child(3)")
      .allTextContents();
    expect(titles).toEqual(rows.slice(0, 26).map((row) => row.project_title));
    await expect(print).toContainText("25h 25m total");
    await expect(print).toContainText("Mar 8, 2026 GMT+9");
    await expect(print).toContainText("Apr 2, 2026 GMT+9");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(print).toHaveCount(0);

    const saved = page.waitForEvent("download");
    await downloadButton.click();
    const result = await saved;
    const csv = parseCsv(await readFile(await result.path(), "utf8"));
    expect(csv).toHaveLength(27);
    expect(csv[0]).toHaveLength(14);
    expect(csv.slice(1).map((cols) => cols[0])).toEqual(
      rows.slice(0, 26).map((row) => row.id),
    );
    expect(csv[1][1]).toBe("'" + rows[0].project_title);
    expect(csv[1][6]).toContain("2026-03-08");
    expect(csv[1][8]).toBe(String(25 / 60));
    expect(csv[1][13]).toBe("2026-04-02");
    await main.getByRole("button", { name: "Show 1 more" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(26);
    await main
      .getByRole("combobox", { name: "Record type" })
      .selectOption("certified");
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list.getByRole("button", { name: /Delete/ })).toHaveCount(0);
    await main.getByRole("button", { name: "Clear filters" }).click();
    await search.fill(rows[28].project_title);
    await expect(main.getByText("No matching records")).toBeVisible();
    await search.fill(rows[1].project_title);
    await list
      .getByRole("button", { name: /Delete self-reported hours/ })
      .click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(rows[1].project_title);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await list
      .getByRole("button", { name: /Delete self-reported hours/ })
      .click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(main.getByText("No matching records")).toBeVisible();
    const remaining = await admin
      .from("certificates")
      .select("id")
      .in("id", [rows[0].id, rows[1].id, rows[28].id]);
    expect(remaining.error).toBeNull();
    expect(remaining.data?.map((r) => r.id).sort()).toEqual(
      [rows[0].id, rows[28].id].sort(),
    );
    expectNoBrowserFailures(failures);
  } finally {
    const cleanup = await admin
      .from("certificates")
      .delete()
      .in(
        "id",
        rows.map((row) => row.id),
      )
      .in("user_id", [owner.id, other.id]);
    expect(cleanup.error).toBeNull();
  }
});
