import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { loadCsfFeedFixture, namedAdminId } from "./feed-fixtures";
import { loginAs } from "./helpers";

test("the waiver editor loads a local PDF worker only after a file is selected", async ({
  page,
}) => {
  const fixture = await loadCsfFeedFixture();
  const id = randomUUID();
  const userId = await namedAdminId(fixture);
  const title = "Fictional waiver " + id;
  const { error } = await fixture.admin.from("project_drafts").insert({
    id,
    user_id: userId,
    title,
    draft_data: {
      step: 4,
      waiverRequired: true,
      eventType: "oneTime",
      basicInfo: {
        title,
        location: "Local fixture",
        description: "Local-only volunteer orientation.",
        organizationId: null,
        projectTimezone: "America/Los_Angeles",
      },
      schedule: {
        oneTime: {
          date: "2090-01-12",
          startTime: "09:00",
          endTime: "11:00",
          volunteers: 5,
        },
      },
    },
  });
  expect(error).toBeNull();
  try {
    const external: string[] = [];
    const workers: string[] = [];
    page.on("worker", (worker) => workers.push(worker.url()));
    await page.context().route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
        return route.continue();
      external.push(url.origin);
      await route.abort("blockedbyclient");
    });
    await loginAs(page, "admin", "/projects/create?draft=" + id);
    const toggle = page.getByRole("switch", {
      name: "Require waiver signature",
    });
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute("aria-checked")) === "false")
      await toggle.click();
    const input = page.locator('input[type=file][accept="application/pdf"]');
    await expect(input).toHaveCount(1);
    const existing = workers.length;
    const pdf = await PDFDocument.create();
    const first = pdf.addPage([460, 520]);
    pdf
      .getForm()
      .createTextField("Fictional name")
      .addToPage(first, { x: 10, y: 270, width: 300, height: 30 });
    const file = Buffer.from(await pdf.save());
    await input.setInputFiles({
      name: "fictional.pdf",
      mimeType: "application/pdf",
      buffer: file,
    });
    const dialog = page.getByRole("dialog", { name: "Configure Waiver" });
    await expect(dialog).toBeVisible({ timeout: 30000 });
    await expect(dialog.locator("canvas").first()).toBeVisible({
      timeout: 30000,
    });
    expect(workers.length).toBeGreaterThan(existing);
    for (const worker of workers.slice(existing))
      expect(new URL(worker).origin).toBe(new URL(page.url()).origin);
    expect(external).toEqual([]);
  } finally {
    // Stop any pending draft autosave before deleting the exact fixture.
    await page.close();
    const cleanup = await fixture.admin
      .from("project_drafts")
      .delete()
      .eq("id", id)
      .eq("user_id", userId);
    expect(cleanup.error).toBeNull();
  }
});
