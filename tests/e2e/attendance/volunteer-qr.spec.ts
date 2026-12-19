import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import { createClient } from "@supabase/supabase-js";
import { devices, expect, test } from "@playwright/test";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";

import { getCsfIsolatedSupabaseEnv } from "../../../scripts/local-dev/dv-local-env.mjs";
import { cleanupAttendanceFixture, signInHostedFixture } from "./environment";

const requireFromTest = createRequire(import.meta.url);

test("the organizer's QR checks a volunteer in and preserves checkout on reload", async ({
  browser,
  baseURL,
}) => {
  const env = getCsfIsolatedSupabaseEnv();
  if (!baseURL || new URL(baseURL).hostname !== "localhost")
    throw new Error("QR acceptance requires the owned local app.");

  // Center a short, publishable shift around now without crossing project midnight.
  const now = new Date();
  const projectZone =
    now.getUTCHours() < 6 || now.getUTCHours() >= 18 ? "Pacific/Fiji" : "UTC";
  const timezoneId = projectZone === "UTC" ? "Pacific/Fiji" : "UTC";
  const projectDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: projectZone,
  });
  const date = projectDate.format(now);
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: projectZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const startTime = clock.format(now.getTime() - 30 * 60000);
  const endTime = clock.format(now.getTime() + 90 * 60000);
  const organizer = await browser.newContext({ baseURL, timezoneId });
  const volunteer = await browser.newContext({
    ...devices["iPhone 13"],
    baseURL,
    timezoneId,
  });
  const admin = createClient(env.url, env.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const projectId = randomUUID();
  const signupId = randomUUID();
  const suffix = projectId.slice(0, 8);
  const password = randomBytes(24).toString("base64url");
  const userIds: string[] = [];
  try {
    for (const [role, context] of [
      ["coordinator", organizer],
      ["walkin", volunteer],
    ] as const) {
      const email = `attendance.${role}.${suffix}@local.test`;
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: `Fictional QR ${role}`,
          username: `qr-${role}-${suffix}`,
        },
      });
      if (error || !data.user) throw new Error("Could not create QR fixture");
      userIds.push(data.user.id);
      await signInHostedFixture(
        context,
        { url: env.url, appUrl: baseURL, publishableKey: env.anonKey },
        { email, password, userId: data.user.id },
      );
    }

    const project = await admin.from("projects").insert({
      id: projectId,
      creator_id: userIds[0],
      title: `Fictional QR session ${suffix}`,
      description: "Local attendance fixture",
      location: "Fictional park",
      verification_method: "qr-code",
      event_type: "oneTime",
      schedule: {
        oneTime: {
          date: projectDate.format(now.getTime() + 3 * 86400000),
          startTime,
          endTime,
          volunteers: 2,
        },
      },
      project_timezone: projectZone,
      status: "in-progress",
      workflow_status: "published",
      visibility: "unlisted",
    });
    expect(project.error).toBeNull();
    const signup = await admin.from("project_signups").insert({
      id: signupId,
      project_id: projectId,
      user_id: userIds[1],
      schedule_id: "oneTime",
      status: "approved",
    });
    expect(signup.error).toBeNull();

    const dashboard = await organizer.newPage();
    await dashboard.goto(`/projects/${projectId}`);
    await dashboard.getByRole("button", { name: "Preview QR codes" }).click();
    await expect(
      dashboard.getByRole("dialog").getByText(/^Scannable in/),
    ).toBeVisible();
    await expect(
      dashboard.getByRole("button", { name: "Print QR code" }),
    ).toBeDisabled();
    const active = await admin
      .from("projects")
      .update({
        schedule: { oneTime: { date, startTime, endTime, volunteers: 2 } },
      })
      .eq("id", projectId);
    expect(active.error).toBeNull();
    await dashboard.reload();
    const projectPath = `/projects/${projectId}`;
    await dashboard.route(
      (url) => url.pathname === projectPath,
      async (route) => {
        if (
          route.request().method() === "POST" &&
          route.request().headers()["next-action"]
        ) {
          await route.abort("failed");
        } else {
          await route.continue();
        }
      },
    );
    await dashboard.getByRole("button", { name: "View QR codes" }).click();
    const qrDialog = dashboard.getByRole("dialog", {
      name: "QR code check-in",
    });
    await expect(
      qrDialog.getByText("Scannable now", { exact: true }),
    ).toBeVisible();
    await expect(qrDialog.getByRole("alert")).toHaveText(
      "Couldn’t load this QR code.",
    );
    await dashboard.unrouteAll({ behavior: "wait" });
    await qrDialog.getByRole("button", { name: "Retry QR code" }).click();
    const qrImage = qrDialog.getByRole("img", {
      name: "Scan to check in to this session",
    });
    await expect(qrImage).toBeVisible();
    const wasm = requireFromTest.resolve("zxing-wasm/reader/zxing_reader.wasm");
    prepareZXingModule({ overrides: { wasmBinary: readFileSync(wasm) } });
    let scannedLink: URL | undefined;
    await expect(async () => {
      const codes = await readBarcodes(await qrImage.screenshot(), {
        formats: ["QRCode"],
      });
      expect(codes).toHaveLength(1);
      scannedLink = new URL(codes[0].text);
    }).toPass({ timeout: 30_000 });
    if (
      !scannedLink ||
      scannedLink.origin !== new URL(baseURL).origin ||
      scannedLink.pathname !== `/attend/${projectId}/prepare` ||
      !scannedLink.searchParams.has("challenge")
    )
      throw new Error("Organizer QR did not encode the local event link");

    await dashboard.close();
    const projectView = await volunteer.newPage();
    const status = projectView.getByRole("region", { name: "Your signup" });
    const shortcut = projectPath + "?checkedIn=true&schedule=oneTime";
    // A bookmarked URL must never be enough to claim attendance.
    await projectView.goto(shortcut);
    await expect(
      status.getByText("Check-in is open!", { exact: true }),
    ).toBeVisible();
    await expect(
      status.getByText("Attendance confirmed", { exact: true }),
    ).toHaveCount(0);

    const phone = await volunteer.newPage();
    await phone.setContent("<a>Open scanned link</a>");
    const link = phone.getByText("Open scanned link");
    await link.evaluate(
      (el, href) => el.setAttribute("href", href),
      scannedLink.href,
    );
    await link.click();
    await phone.getByRole("button", { name: "Confirm attendance" }).click();
    const leave = phone.getByRole("button", {
      name: "Leave event",
      exact: true,
    });
    await expect(leave).toBeVisible();
    // Allow time for cold compilation while ruling out a viewer-zone end time.
    await expect(phone.getByText(/^1h (?:2\d|30)m remaining$/)).toBeVisible();
    await projectView.goto(projectPath);
    const confirmed = status.getByText("Attendance confirmed", { exact: true });
    await expect(confirmed).toBeVisible();
    await expect(status.getByText(/^1h (?:2\d|30)m remaining$/)).toBeVisible();
    const dashboardLink = status.getByRole("link", {
      name: "View volunteer dashboard",
    });
    await expect(dashboardLink).toHaveAttribute("href", "/dashboard");
    await projectView.goto(shortcut);
    await expect(confirmed).toBeVisible();
    await expect(status.getByRole("progressbar")).toBeVisible();
    await phone.reload();
    await leave.click();
    await phone
      .getByRole("alertdialog")
      .getByRole("button", { name: "Leave event" })
      .click();
    const completed = phone.getByRole("heading", { name: "Event completed" });
    await expect(completed).toBeVisible();
    await phone.reload();
    await expect(completed).toBeVisible();
    await expect(leave).toHaveCount(0);
    await projectView.reload();
    await expect(
      status.getByText("Attendance completed", { exact: true }),
    ).toBeVisible();
    await expect(status.getByText(/^Checked out at /)).toBeVisible();
    await expect(confirmed).toHaveCount(0);
    await expect(status.getByRole("progressbar")).toHaveCount(0);
    await expect(dashboardLink).toBeVisible();
    await expect
      .poll(() =>
        projectView.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      )
      .toBeLessThanOrEqual(1);
    const record = await admin
      .from("project_signups")
      .select("status,check_in_time,check_out_time")
      .eq("id", signupId)
      .single();
    expect(record.error).toBeNull();
    expect(record.data?.status).toBe("attended");
    expect(Date.parse(record.data!.check_out_time)).toBeGreaterThanOrEqual(
      Date.parse(record.data!.check_in_time),
    );
  } finally {
    await Promise.all([organizer.close(), volunteer.close()]);
    expect(await cleanupAttendanceFixture(admin, projectId, userIds)).toEqual(
      [],
    );
  }
});
