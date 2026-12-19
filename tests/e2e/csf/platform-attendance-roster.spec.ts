import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import {
  expectNoBrowserFailures,
  expectNoHorizontalOverflow,
  localActors,
  loginAs,
  watchBrowserFailures,
} from "./helpers";

test.use({ timezoneId: "Asia/Tokyo", viewport: { width: 320, height: 740 } });
test("an organizer checks in a guest once, reviews all matches and prints in project time", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { admin } = await loadCsfFeedFixture();
  const owner = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.admin.email)
    .single();
  if (owner.error || !owner.data)
    throw Error("Missing attendance organizer fixture");
  const failures = watchBrowserFailures(page);
  const projectId = randomUUID();
  const start = new Date(Date.now() - 60 * 60_000).toISOString();
  const end = new Date(Date.now() + 3 * 60 * 60_000).toISOString();
  const guests = Array.from({ length: 45 }, (_, i) => ({
    id: randomUUID(),
    project_id: projectId,
    name:
      i === 0
        ? "Ari Guest"
        : i === 1
          ? "Bo Pending"
          : i === 2
            ? "Ca Rejected"
            : i === 3
              ? "De Unconfirmed"
              : "Greeter " + String(i).padStart(3, "0"),
    email: `roster-${projectId.slice(0, 8)}-${i}@example.org`,
    confirmed_at: i === 3 ? null : start,
  }));
  const signup = guests.map((guest, i) => ({
    id: randomUUID(),
    project_id: projectId,
    anonymous_id: guest.id,
    schedule_id: "oneTime",
    status: i === 1 ? "pending" : i === 2 ? "rejected" : "approved",
    volunteer_comment: "Private signup answer",
  }));
  try {
    const created = await admin.from("projects").insert({
      id: projectId,
      creator_id: owner.data.id,
      title: "Fictional welcome shift " + projectId.slice(0, 8),
      description: "Local attendance example",
      location: "Welcome tent",
      visibility: "public",
      status: "in-progress",
      workflow_status: "published",
      project_timezone: "UTC",
      event_type: "oneTime",
      verification_method: "manual",
      schedule: {
        oneTime: {
          date: start.slice(0, 10),
          startTime: start.slice(11, 16),
          endTime: end.slice(11, 16),
          volunteers: 55,
        },
      },
    });
    expect(created.error).toBeNull();
    expect(
      (await admin.from("anonymous_signups").insert(guests)).error,
    ).toBeNull();
    expect(
      (await admin.from("project_signups").insert(signup)).error,
    ).toBeNull();
    const path = `/projects/${projectId}/attendance`;
    await loginAs(page, "admin", path);
    const main = page.getByRole("main");
    const roster = main.getByRole("list", { name: "Volunteer attendance" });
    await expect(roster.getByRole("listitem")).toHaveCount(40);
    await expect(main.getByText("44 of 44 signups · UTC")).toBeVisible();
    await expect(main.getByText("Ca Rejected")).toHaveCount(0);
    await expect(main.getByText("Awaiting guest confirmation")).toBeVisible();
    await expect(
      main.getByRole("button", { name: /Check in (Bo|De)/ }),
    ).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await main.getByRole("button", { name: "Next", exact: true }).click();
    await expect(roster.getByRole("listitem")).toHaveCount(4);
    await expect(roster.getByText(/Greeter 044/)).toBeVisible();
    const search = main.getByRole("searchbox", { name: "Find a volunteer" });
    await search.fill(guests[0].email);
    const checkIn = roster.getByRole("button", { name: "Check in Ari Guest" });
    await expect(checkIn).toBeEnabled();
    let commands = 0;
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.headers()["next-action"] &&
        new URL(request.url()).pathname === path
      )
        commands++;
    });
    await checkIn.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    const checkOut = roster.getByRole("button", {
      name: "Check out Ari Guest",
    });
    await expect(checkOut).toBeEnabled();
    await expect(roster.getByText(/UTC$/u).last()).toBeVisible();
    expect(commands).toBe(1);
    await checkOut.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await expect(
      roster.getByText("Checked out", { exact: true }),
    ).toBeVisible();
    await expect(checkOut).toHaveCount(0);
    expect(commands).toBe(2);
    const saved = await admin
      .from("project_signups")
      .select("check_in_time,check_out_time,status")
      .eq("id", signup[0].id)
      .single();
    expect(saved.error).toBeNull();
    expect(saved.data?.status).toBe("attended");
    expect(Date.parse(saved.data!.check_out_time)).toBeGreaterThan(
      Date.parse(saved.data!.check_in_time),
    );

    await page.evaluate(() => {
      window.print = () => window.dispatchEvent(new Event("beforeprint"));
    });
    const print = main.getByRole("button", {
      name: "Print attendance",
      exact: true,
    });
    const printed = page.locator("#live-attendance-print");
    await print.click();
    await expect(printed.locator("tbody tr")).toHaveCount(1);
    await expect(printed).toContainText("Ari Guest");
    await expect(printed).not.toContainText("JST");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(printed).toHaveCount(0);
    await search.fill("");
    const pending = main.getByRole("button", { name: "Pending, 2" });
    await pending.focus();
    await page.keyboard.press("Enter");
    await expect(pending).toHaveAttribute("aria-pressed", "true");
    await expect(roster.getByRole("listitem")).toHaveCount(2);
    await main.getByRole("button", { name: "Clear filters" }).click();
    await print.click();
    await expect(printed.locator("tbody tr")).toHaveCount(44);
    await expect(printed).not.toContainText("Private signup answer");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expectNoHorizontalOverflow(page);
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.reload();
    await expect(
      roster.getByText("Checked out", { exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("link", { name: "Review hours" }),
    ).toHaveAttribute("href", path.replace("/attendance", "/hours"));
    await expectNoHorizontalOverflow(page);
    expectNoBrowserFailures(failures);
  } finally {
    for (const table of ["project_signups", "anonymous_signups"]) {
      const cleaned = await admin
        .from(table)
        .delete()
        .eq("project_id", projectId);
      expect(cleaned.error).toBeNull();
    }
    const removed = await admin
      .from("projects")
      .delete()
      .eq("id", projectId)
      .eq("creator_id", owner.data.id);
    expect(removed.error).toBeNull();
  }
});
