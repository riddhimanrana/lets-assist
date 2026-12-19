import { readFile } from "node:fs/promises";
import { parseCsv } from "../../../lib/certificates/csv";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";
import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { localActors, loginAs, expectNoHorizontalOverflow } from "./helpers";

test.use({ timezoneId: "America/Los_Angeles", locale: "en-US" });

test("self-reported hours reject a missing local time and preserve a DST interval through the certificate", async ({
  page,
}) => {
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const title = `E2E timezone ${randomUUID()}`;
  const externalRequests: string[] = [];
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
      await route.continue();
    } else {
      externalRequests.push(url.origin);
      await route.abort("blockedbyclient");
    }
  });
  const matching = () =>
    admin
      .from("certificates")
      .select("id", { count: "exact", head: true })
      .eq("project_title", title)
      .eq("type", "self-reported");

  try {
    await loginAs(page, "member", "/dashboard");
    await page
      .getByRole("button", { name: "Add self-reported hours", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Add self-reported hours",
    });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Title *", { exact: true }).fill(title);
    await dialog
      .getByLabel("Creator / supervisor *", { exact: true })
      .fill("Fictional timezone supervisor");
    await dialog
      .getByRole("button", { name: "Select date", exact: true })
      .click();
    const calendar = page.locator('[data-slot="calendar"]');
    await expect(calendar).toBeVisible();
    const date = calendar.locator('[data-day="3/8/2026"]');
    for (let month = 0; month < 120 && (await date.count()) === 0; month++) {
      await calendar.getByRole("button", { name: /previous month/i }).click();
    }
    await expect(date).toHaveCount(1);
    await date.click();
    const times = dialog.locator('input[type="time"]');
    await expect(times).toHaveCount(2);
    await times.nth(0).fill("02:30");
    await times.nth(1).fill("04:30");
    const invalidResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/self-reported-hours" &&
        response.request().method() === "POST",
    );
    await dialog
      .getByRole("button", { name: "Add hours", exact: true })
      .click();
    const invalid = await invalidResponse;
    expect(invalid.status()).toBe(400);
    expect(invalid.request().postDataJSON()).toMatchObject({
      title,
      date: "2026-03-08",
      startTime: "02:30",
      timeZone: "America/Los_Angeles",
    });
    await expect(
      page.getByText(
        "This local time does not exist in the selected time zone.",
        { exact: true },
      ),
    ).toBeVisible();
    const rejectedRows = await matching();
    expect(rejectedRows.error).toBeNull();
    expect(rejectedRows.count).toBe(0);
    await expect(dialog.getByLabel("Title *", { exact: true })).toHaveValue(
      title,
    );

    await times.nth(0).fill("01:30");
    await times.nth(1).fill("03:30");
    await expect(
      dialog.getByText("Duration: 1h", { exact: true }),
    ).toBeVisible();
    let capturedResult:
      | { success: boolean; certificate: { id: string; type: string } }
      | undefined;
    const submissionKeys: string[] = [];
    let conflictKey: string | undefined;
    let firstId: string | undefined;
    let navigations = 0;
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame())
        navigations++;
    });
    const origin = new URL(page.url()).origin;
    await page.route("**/api/self-reported-hours", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (
        url.origin !== origin ||
        url.pathname !== "/api/self-reported-hours" ||
        request.method() !== "POST"
      ) {
        await route.fallback();
        return;
      }
      const body = request.postDataJSON();
      if (body.title !== title || body.startTime !== "01:30") {
        await route.fallback();
        return;
      }
      if (!conflictKey) {
        conflictKey = request.headers()["idempotency-key"];
        await route.fulfill({
          status: 409,
          json: {
            code: "submission_conflict",
            error: "This key is already in use.",
          },
        });
        return;
      }
      const response = await route.fetch({ maxRedirects: 0 });
      const responseBody = await response.body();
      capturedResult = JSON.parse(responseBody.toString());
      submissionKeys.push(request.headers()["idempotency-key"]);
      if (submissionKeys.length === 1 && response.ok()) {
        firstId = capturedResult?.certificate.id;
        // The write committed but its receipt never reached the form.
        await route.fulfill({
          status: 503,
          json: { error: "Test receipt unavailable." },
        });
        return;
      }
      await route.fulfill({ response, body: responseBody });
    });
    const submit = async () => {
      const next = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/self-reported-hours" &&
          response.request().method() === "POST",
      );
      await dialog
        .getByRole("button", { name: "Add hours", exact: true })
        .click();
      return next;
    };
    expect((await submit()).status()).toBe(409);
    expect(conflictKey).toBeTruthy();
    expect((await matching()).count).toBe(0);
    expect((await submit()).status()).toBe(503);
    expect(submissionKeys[0]).not.toEqual(conflictKey);
    await expect(dialog.getByLabel("Title *", { exact: true })).toHaveValue(
      title,
    );
    expect(firstId).toBeTruthy();
    expect((await submit()).status()).toBe(200);
    expect(submissionKeys[0]).toBeTruthy();
    expect(submissionKeys).toEqual([submissionKeys[0], submissionKeys[0]]);
    expect((await matching()).count).toBe(1);
    expect(capturedResult).toBeDefined();
    const result = capturedResult!;
    expect(result.success).toBe(true);
    expect(result.certificate.id).toBe(firstId);
    await expect(dialog).toBeHidden();
    await page.getByRole("tab", { name: "All hours", exact: true }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    expect(navigations).toBe(0);
    expect(result.certificate.type).toBe("self-reported");
    const stored = await admin
      .from("certificates")
      .select("id,event_start,event_end,is_certified,type")
      .eq("id", result.certificate.id)
      .eq("project_title", title)
      .single();
    expect(stored.error).toBeNull();
    expect(stored.data?.is_certified).toBe(false);
    expect(new Date(stored.data!.event_start).toISOString()).toBe(
      "2026-03-08T09:30:00.000Z",
    );
    expect(new Date(stored.data!.event_end).toISOString()).toBe(
      "2026-03-08T10:30:00.000Z",
    );
    const search = page.getByRole("searchbox", {
      name: "Search volunteer hours",
    });
    await search.fill(title);
    await page
      .getByRole("button", { name: "Select date range", exact: true })
      .click();
    await expect(calendar).toBeVisible();
    for (let i = 0; i < 120 && (await date.count()) === 0; i++) {
      await calendar.getByRole("button", { name: /previous month/i }).click();
    }
    await date.first().click();
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Export", exact: true }).click();
    const exportPanel = page.getByRole("tabpanel", {
      name: "Export",
      exact: true,
    });
    const exportSearch = exportPanel.getByRole("searchbox", {
      name: "Search volunteer hours",
    });
    await expect(exportSearch).toHaveValue(title);
    await expect(
      page.getByText("Showing 1 of 1 selected entries", { exact: false }),
    ).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe(
      "volunteer-hours-filtered-2026-03-08.csv",
    );
    const rows = parseCsv(await readFile(await file.path(), "utf8"));
    expect(rows).toHaveLength(2);
    expect(rows[1][1]).toBe(title);
    expect(rows[1][5]).toBe("self-reported");
    expect(rows[1][8]).toBe("1");
    await page.setViewportSize({ width: 375, height: 800 });
    await expectNoHorizontalOverflow(page);
    await exportPanel
      .getByRole("button", { name: "Clear hours filters" })
      .click();
    await expect(exportSearch).toHaveValue("");
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/certificates/${result.certificate.id}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(
      page.getByRole("heading", {
        name: "Self-reported certificate",
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("1 hour", { exact: true })).toBeVisible();
    await page.goto("/dashboard", { waitUntil: "domcontentloaded" });
    await page.getByRole("tab", { name: "All hours", exact: true }).click();
    await page
      .getByRole("button", { name: "Delete " + title, exact: true })
      .click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
    expect((await matching()).count).toBe(0);
    expect(externalRequests).toEqual([]);
  } finally {
    const cleanup = await admin
      .from("certificates")
      .delete()
      .eq("project_title", title)
      .eq("type", "self-reported");
    expect(cleanup.error).toBeNull();
    const remaining = await matching();
    expect(remaining.error).toBeNull();
    expect(remaining.count).toBe(0);
  }
});

test("goal saves preserve legacy fields, refuse stale tabs and explicitly repair invalid targets", async ({
  page,
}) => {
  const local = getCsfIsolatedSupabaseEnv();
  const db = createClient(local.url, local.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const fixture = await db
    .from("profiles")
    .select("id,volunteer_goals")
    .eq("email", localActors.member.email)
    .single();
  expect(fixture.error).toBeNull();
  if (!fixture.data) throw new Error("Fictional member unavailable");
  const { id, volunteer_goals: original } = fixture.data;
  const set = async (value: unknown) => {
    const result = await db
      .from("profiles")
      .update({ volunteer_goals: value })
      .eq("id", id)
      .select("id")
      .single();
    expect(result.error).toBeNull();
    expect(result.data?.id).toBe(id);
  };
  const read = async () => {
    const result = await db
      .from("profiles")
      .select("volunteer_goals")
      .eq("id", id)
      .single();
    expect(result.error).toBeNull();
    return result.data?.volunteer_goals;
  };
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const changeHours = async (value: string) => {
    await button("Edit hours goal").click();
    await page.getByRole("spinbutton", { name: "Hours goal" }).fill(value);
    await button("Save hours goal").click();
  };
  try {
    await set(null);
    await loginAs(page, "member", "/dashboard");
    const period = page.getByRole("combobox", { name: "Goal period" });
    const selected = period.locator('[data-slot="select-value"]');
    await expect(selected).toHaveText("Lifetime");
    await period.click();
    await page.getByRole("option", { name: /^Fall / }).click();
    await expect(selected).toHaveText(/^Fall \d{4}$/);
    await expect(
      page.getByText("Verified hours and projects in this period"),
    ).toBeVisible();
    await period.press("Enter");
    await page.getByRole("option", { name: "Lifetime", exact: true }).click();
    await expect(selected).toHaveText("Lifetime");
    await expect(
      page.getByText("Verified hours and projects in this period"),
    ).toHaveCount(0);
    await button("Set hours goal").click();
    await page.getByRole("spinbutton", { name: "Hours goal" }).fill("8");
    await button("Save hours goal").click();
    await expect(button("Edit hours goal")).toBeVisible();
    expect(await read()).toEqual({ hours_goal: 8, events_goal: 0 });
    const legacy = {
      hours_goal: 6,
      events_goal: 3,
      legacy: { oldTag: "Fictional" },
    };
    await set(legacy);
    await changeHours("14");
    await expect(button("Edit projects goal")).toBeVisible();
    expect(await read()).toEqual(legacy);
    await changeHours("22");
    await expect(button("Edit hours goal")).toBeVisible();
    expect(await read()).toEqual({ ...legacy, hours_goal: 22 });
    await set({ ...legacy, events_goal: "invalid" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await button("Repair goals").click();
    await expect(button("Set projects goal")).toBeVisible();
    expect(await read()).toEqual({ ...legacy, events_goal: 0 });
  } finally {
    await set(original);
  }
});
