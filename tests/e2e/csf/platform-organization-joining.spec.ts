import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import {
  getCsfIsolatedSupabaseEnv,
  inspectCsfIsolatedWorkDir,
} from "../../../scripts/local-dev/dv-local-env.mjs";
import { localTestPassword, loginWithEmail } from "./helpers";

const requireFromTest = createRequire(import.meta.url);

function schoolFixture() {
  const local = getCsfIsolatedSupabaseEnv();
  const admin = createClient(local.url, local.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const organizationId = randomUUID();
  const name = "Fictional Grove School";
  const username = "grove-" + organizationId.slice(0, 8);
  const code = "0" + String(randomInt(10000, 100000));
  const accounts: string[] = [];
  const path = "/organization/" + username;
  const invitation =
    "/organization/join?code=" + code + "&org=" + organizationId;
  async function create() {
    const org = await admin.from("organizations").insert({
      id: organizationId,
      name,
      username,
      type: "school",
      join_code: code,
    });
    expect(org.error).toBeNull();
  }
  async function account(
    role?: "admin" | "member",
    fullName = "Fictional school volunteer",
  ) {
    const email = "school." + randomUUID() + "@local.test";
    const result = await admin.auth.admin.createUser({
      email,
      password: localTestPassword(),
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });
    expect(result.error).toBeNull();
    const id = result.data.user!.id;
    accounts.push(id);
    if (role)
      expect(
        (
          await admin.from("organization_members").insert({
            organization_id: organizationId,
            user_id: id,
            role,
            status: "active",
          })
        ).error,
      ).toBeNull();
    return { email, id };
  }
  async function cleanup() {
    expect(
      (await admin.from("organizations").delete().eq("id", organizationId))
        .error,
    ).toBeNull();
    for (const id of accounts)
      expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
  }
  return {
    admin,
    organizationId,
    name,
    code,
    path,
    invitation,
    create,
    account,
    cleanup,
  };
}

async function checkWidth(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    )
    .toBeLessThanOrEqual(1);
}

test("an admin can budget for a growing roster without creating a payment or exposing billing to a member", async ({
  page,
  browser,
  baseURL,
}) => {
  const school = schoolFixture();
  const studentPage = await browser.newPage({ baseURL });
  try {
    await school.create();
    const owner = await school.account("admin");
    const student = await school.account("member");
    const billing = school.path + "/billing";
    await loginWithEmail(page, owner.email, billing);
    const input = page.getByLabel("Expected active members");
    await expect(input).toHaveValue("2");
    await page.setViewportSize({ width: 375, height: 812 });
    await input.fill("125");
    await expect(
      page.getByText("$5.00 more than the current estimate"),
    ).toBeVisible();
    await expect(page.getByText(/No payment is due/)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Test checkout" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Stripe test checkout/ }),
    ).toHaveCount(0);
    await checkWidth(page);
    await input.fill("12.5");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await page.getByRole("button", { name: "Reset", exact: true }).click();
    await expect(input).toHaveValue("2");
    await loginWithEmail(studentPage, student.email, school.path);
    await studentPage.goto(billing);
    await expect(
      studentPage
        .getByText(/not found|couldn.t find|doesn.t exist|404/i)
        .first(),
    ).toBeVisible();
    await expect(studentPage.getByLabel("Expected active members")).toHaveCount(
      0,
    );
    await expect(studentPage.getByText(/Estimated total/)).toHaveCount(0);
  } finally {
    await studentPage.close();
    await page.close();
    await school.cleanup();
  }
});

test("two simultaneous departures leave one active administrator even with an inactive backup", async () => {
  const school = schoolFixture();
  const { admin, organizationId } = school;
  try {
    await school.create();
    await school.account("admin");
    await school.account("admin");
    const backup = await school.account();
    const added = await admin.from("organization_members").insert({
      organization_id: organizationId,
      user_id: backup.id,
      role: "admin",
      status: "inactive",
    });
    expect(added.error).toBeNull();
    const activeAdmins = async () => {
      const result = await admin
        .from("organization_members")
        .select("id,user_id")
        .eq("organization_id", organizationId)
        .eq("role", "admin")
        .eq("status", "active");
      if (result.error) throw Error("Administrator lookup failed");
      return result.data;
    };
    const before = await activeAdmins();
    expect(before).toHaveLength(2);
    const departures = await Promise.all(
      before.map((member) =>
        admin.rpc("remove_organization_member_with_autojoin_suppression", {
          p_organization_id: organizationId,
          p_membership_id: member.id,
          p_removed_by: member.user_id,
        }),
      ),
    );
    expect(departures.filter((r) => r.data === true)).toHaveLength(1);
    expect(departures.filter((r) => r.error?.code === "23514")).toHaveLength(1);
    expect(await activeAdmins()).toHaveLength(1);
  } finally {
    await school.cleanup();
  }
});

test("an administrator exports the filtered roster and a member cannot see other students' email addresses", async ({
  page,
  browser,
  baseURL,
}) => {
  const school = schoolFixture();
  const studentPage = await browser.newPage({ baseURL });
  try {
    await school.create();
    const admin = await school.account("admin", "Grove Coordinator");
    const student = await school.account("member", "Grove Student");
    const peer = await school.account("member", "Grove Classmate");
    const membersPath = school.path + "?tab=members";
    await loginWithEmail(page, admin.email, membersPath);
    const search = page.getByRole("searchbox", { name: "Search members" });
    await expect(search).toHaveAttribute("placeholder", /email/);
    await search.fill(student.email.toUpperCase());
    await expect(
      page.getByText("Grove Student", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("Grove Classmate", { exact: true }),
    ).toHaveCount(0);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export hours" }).click();
    const csv = readFileSync(await (await download).path(), "utf8");
    expect(csv.trim().split("\n")).toHaveLength(2);
    expect(csv).toContain("Grove Student");
    expect(csv).not.toContain("Grove Classmate");
    expect(csv).not.toContain("@local.test");
    await page.setViewportSize({ width: 360, height: 800 });
    const roster = page.getByRole("table", { name: "Members" });
    await expect(
      roster.getByText(student.email, { exact: true }),
    ).toBeVisible();
    await checkWidth(page);
    await expect
      .poll(() =>
        roster.evaluate((table) => {
          const container = table.parentElement!;
          return container.scrollWidth - container.clientWidth;
        }),
      )
      .toBeLessThanOrEqual(1);
    await expect(
      roster.getByRole("button", { name: "Actions for Grove Student" }),
    ).toBeVisible();
    await roster
      .getByRole("button", { name: /View hours for Grove Student/ })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Grove Student" }),
    ).toBeVisible();
    await loginWithEmail(studentPage, student.email, membersPath);
    await expect(
      studentPage.getByRole("searchbox", { name: "Search members" }),
    ).toHaveAttribute("placeholder", "Name or @username");
    await expect(
      studentPage.getByRole("button", { name: "Export hours" }),
    ).toHaveCount(0);
    await expect(studentPage.getByRole("main")).not.toContainText(peer.email);
    await studentPage.goto(school.path + "/settings?section=invitations");
    await expect(studentPage).toHaveURL((url) => url.pathname === school.path);
    await expect(
      studentPage.getByRole("button", { name: "Invite people" }),
    ).toHaveCount(0);
  } finally {
    await studentPage.close();
    await page.close();
    await school.cleanup();
  }
});

test("a student reviews the account and school, joins once, and can return with a formatted code", async ({
  page,
}) => {
  const school = schoolFixture();
  const { admin, organizationId, code, invitation, path } = school;
  try {
    await school.create();
    const student = await school.account();
    const membership = async () => {
      const rows = await admin
        .from("organization_members")
        .select("role,status")
        .eq("user_id", student.id);
      expect(rows.error).toBeNull();
      return rows.data;
    };
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/organization/join");
    const field = page.getByLabel("Join code", { exact: true });
    await field.fill("GROVE1");
    await field.press("Enter");
    await expect(
      page.getByRole("alert").filter({ hasText: "class code" }),
    ).toBeVisible();
    await field.fill(new URL(invitation, page.url()).href);
    await page.getByRole("button", { name: "Review organization" }).click();
    const signIn = page.getByRole("link", { name: "Sign in to join" });
    await expect(signIn).toBeVisible();
    for (const link of [
      signIn,
      page.getByRole("link", { name: "Create account", exact: true }),
    ]) {
      const href = await link.getAttribute("href");
      expect(new URL(href!, page.url()).searchParams.get("redirect")).toBe(
        invitation,
      );
    }
    await loginWithEmail(page, student.email, invitation);
    await expect(page.getByText(student.email, { exact: true })).toBeVisible();
    await expect(page.getByText(school.name, { exact: true })).toBeVisible();
    await checkWidth(page);
    expect(await membership()).toEqual([]);
    await page
      .getByRole("button", { name: "Join organization", exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(path + "(?:\\?|$)"));
    expect(await membership()).toEqual([{ role: "member", status: "active" }]);
    await page.goto("/organization");
    await expect(
      page.getByText("Your organizations", { exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Join with code" }).first().click();
    await field.fill(code.slice(0, 3) + "-" + code.slice(3));
    await field.press("Enter");
    await expect(
      page.getByRole("link", { name: "Open organization" }),
    ).toBeVisible();
    expect(await membership()).toHaveLength(1);
    await page.goto(invitation.replace(organizationId, randomUUID()));
    await expect(page.getByText(/latest code/)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Join organization" }),
    ).toHaveCount(0);
    expect(
      (
        await admin
          .from("organization_members")
          .update({ status: "inactive" })
          .eq("organization_id", organizationId)
          .eq("user_id", student.id)
      ).error,
    ).toBeNull();
    await page.goto(invitation);
    await expect(page.getByText(/membership is inactive/)).toBeVisible();
    expect(await membership()).toEqual([
      { role: "member", status: "inactive" },
    ]);
  } finally {
    await page.close();
    await school.cleanup();
  }
});

test("an organizer shares a scannable card and replaces it without enrolling a student from a stale link", async ({
  page,
  browser,
}) => {
  const school = schoolFixture();
  const { admin, organizationId, code, invitation, path } = school;
  const studentPage = await browser.newPage({
    baseURL: test.info().project.use.baseURL,
  });
  try {
    await school.create();
    const owner = await school.account("admin");
    const student = await school.account();
    await loginWithEmail(studentPage, student.email, invitation);
    const submit = studentPage.getByRole("button", {
      name: "Join organization",
      exact: true,
    });
    await expect(submit).toBeVisible();
    await loginWithEmail(page, owner.email, path);
    await page.getByRole("button", { name: "Invite", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Invite members" });
    await expect(dialog.getByLabel("Join code", { exact: true })).toHaveValue(
      code,
    );
    const url = new URL(invitation, page.url()).href;
    await expect(
      dialog.getByLabel("Invitation link", { exact: true }),
    ).toHaveValue(url);
    const image = dialog.getByRole("img", {
      name: "Scan to join " + school.name,
    });
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute("aria-busy", "false");
    expect(
      await image.evaluate((canvas: HTMLCanvasElement) => {
        const width = canvas.width;
        const side = Math.floor(width / 6);
        const start = Math.floor((width - side) / 2);
        const pixels = canvas
          .getContext("2d")!
          .getImageData(start, start, side, side).data;
        return pixels.some(
          (red, i) =>
            i % 4 === 0 &&
            pixels[i + 1] > red + 30 &&
            pixels[i + 1] > pixels[i + 2] + 30,
        );
      }),
    ).toBe(true);
    prepareZXingModule({
      overrides: {
        wasmBinary: readFileSync(
          requireFromTest.resolve("zxing-wasm/reader/zxing_reader.wasm"),
        ),
      },
    });
    const codes = await readBarcodes(await image.screenshot(), {
      formats: ["QRCode"],
    });
    expect(codes.map((c) => c.text)).toEqual([url]);
    const [qrDownload] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download QR code" }).click(),
    ]);
    const qrCodes = await readBarcodes(readFileSync(await qrDownload.path()), {
      formats: ["QRCode"],
    });
    expect(qrCodes.map((c) => c.text)).toEqual([url]);
    await qrDownload.delete();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name: "Download join card" }).click(),
    ]);
    const card = await readBarcodes(readFileSync(await download.path()), {
      formats: ["QRCode"],
    });
    expect(card.map((c) => c.text)).toEqual([url]);
    await download.delete();
    await page.setViewportSize({ width: 375, height: 812 });
    await checkWidth(page);
    await dialog.getByRole("button", { name: "Regenerate code" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Regenerate code" })
      .click();
    await expect(
      dialog.getByLabel("Join code", { exact: true }),
    ).not.toHaveValue(code);
    const next = await dialog
      .getByLabel("Join code", { exact: true })
      .inputValue();
    expect(next).toMatch(/^\d{6}$/);
    await submit.click();
    await expect(studentPage.getByText(/code has changed/)).toBeVisible();
    await studentPage.goto(invitation);
    await expect(studentPage.getByText(/latest code/)).toBeVisible();
    await studentPage.goto("/organization/join");
    for (const value of [code, url]) {
      await studentPage.getByLabel("Join code", { exact: true }).fill(value);
      await studentPage
        .getByRole("button", { name: "Review organization" })
        .click();
      await expect(studentPage.getByText(/latest code/)).toBeVisible();
    }
    const result = await admin
      .from("organization_members")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", student.id);
    expect(result.error).toBeNull();
    expect(result.data).toEqual([]);
    await dialog.getByRole("link", { name: "Invite by email" }).click();
    await page
      .getByRole("button", { name: "Show join code and QR card" })
      .click();
    await expect(page.getByLabel("Join code", { exact: true })).toHaveValue(
      next,
    );
    await expect(
      page.getByRole("button", { name: "Invite people" }),
    ).toBeVisible();
  } finally {
    await studentPage.close();
    await page.close();
    await school.cleanup();
  }
});

test("a spreadsheet preview identifies skipped rows before sending and a replacement file needs a new review", async ({
  page,
}) => {
  const school = schoolFixture();
  try {
    await school.create();
    const owner = await school.account("admin");
    await loginWithEmail(
      page,
      owner.email,
      school.path + "/settings?section=invitations",
    );
    await page.getByRole("button", { name: "Invite people" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "File upload" }).click();
    const file = dialog.getByLabel("CSV or Excel file");
    const review = dialog.getByRole("button", { name: "Review import" });
    await file.setInputFiles({
      name: "students.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "email,name\nstudent@example.test,Synthetic student\nSTUDENT@example.test,Duplicate\nbad,Skip",
      ),
    });
    await review.click();
    await expect(
      dialog.getByText("1 valid recipient", { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText("student@example.test")).toBeVisible();
    await expect(dialog.getByText(/2 rows skipped/)).toBeVisible();
    await expect(dialog.getByText(/Skipped rows 3, 4/)).toBeVisible();
    const send = dialog.getByRole("button", { name: "Send invitations" });
    await expect(send).toBeEnabled();
    await dialog.getByRole("button", { name: "Back", exact: true }).click();
    await file.setInputFiles({
      name: "students.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("email,name\nbad,No address"),
    });
    await review.click();
    await expect(dialog.getByText("No valid recipients found")).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(dialog.getByText("student@example.test")).toHaveCount(0);
    const invitations = await school.admin
      .from("organization_invitations")
      .select("id")
      .eq("organization_id", school.organizationId);
    expect(invitations.error).toBeNull();
    expect(invitations.data).toEqual([]);
  } finally {
    await page.close();
    await school.cleanup();
  }
});

test("an organizer sends one local email, skipping a member, a pending invite, a duplicate and bad input", async ({
  page,
}) => {
  const { apiPort } = inspectCsfIsolatedWorkDir(
    process.env.CSF_ISOLATED_WORK_DIR,
  );
  expect(Number(new URL(getCsfIsolatedSupabaseEnv().url).port)).toBe(apiPort);
  const inbox = "http://127.0.0.1:" + (apiPort + 3);
  const school = schoolFixture();
  const { admin, organizationId, path } = school;
  let messageId: string | undefined;
  try {
    await school.create();
    const owner = await school.account("admin");
    const existing = await school.account("member");
    const student = await school.account();
    const pending = "pending." + randomUUID() + "@local.test";
    expect(
      (
        await admin.from("organization_invitations").insert({
          organization_id: organizationId,
          role: "member",
          email: pending,
        })
      ).error,
    ).toBeNull();
    await loginWithEmail(
      page,
      owner.email,
      path + "/settings?section=invitations",
    );
    await page.getByRole("button", { name: "Invite people" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Email addresses")
      .fill(
        [
          existing.email,
          pending,
          student.email,
          student.email.toUpperCase(),
          "not-an-email",
        ].join("\n"),
      );
    await expect(dialog.getByText("3 unique addresses ready")).toBeVisible();
    await expect(dialog.getByText(/1 duplicate removed/)).toBeVisible();
    await expect(dialog.getByText(/1 unrecognized entry/)).toBeVisible();
    await dialog.getByRole("button", { name: "Preview", exact: true }).click();
    await dialog.getByRole("button", { name: "Send 3 invitations" }).click();
    await expect(
      dialog.getByText("1 of 3 emails accepted for sending."),
    ).toBeVisible();
    await expect(
      dialog.getByText(/Already a member of this organization/),
    ).toBeVisible();
    await expect(dialog.getByText(/Already invited/)).toBeVisible();
    const result = await admin
      .from("organization_invitations")
      .select("email,token,role,status")
      .eq("organization_id", organizationId);
    expect(result.error).toBeNull();
    expect(result.data?.map((row) => row.email).sort()).toEqual(
      [pending, student.email].sort(),
    );
    const sent = result.data?.find((row) => row.email === student.email);
    expect(sent?.role).toBe("member");
    expect(sent?.status).toBe("pending");
    await dialog.getByRole("button", { name: "Done", exact: true }).click();
    await expect(
      page.getByText(student.email, { exact: true }).first(),
    ).toBeVisible();
    await page.getByLabel("Search invitations by email").fill(pending);
    await expect(page.getByText(student.email, { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Actions for " + pending }).click();
    await page.getByRole("menuitem", { name: "Cancel invitation" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Cancel invitation" })
      .click();
    await expect(page.getByText("1 invitation cancelled.")).toBeVisible();
    const cancelled = await admin
      .from("organization_invitations")
      .select("status")
      .eq("organization_id", organizationId)
      .eq("email", pending)
      .single();
    expect(cancelled.data?.status).toBe("cancelled");
    const search = new URL("/api/v1/search", inbox);
    search.searchParams.set("query", "to:" + student.email);
    await expect
      .poll(async () => {
        const response = await fetch(search, { redirect: "error" });
        if (!response.ok) throw Error("Local inbox unavailable");
        const { messages } = (await response.json()) as {
          messages: Array<{ ID: string; To: { Address: string }[] }>;
        };
        const mine = messages.filter(
          (m) => m.To.length === 1 && m.To[0]?.Address === student.email,
        );
        messageId = mine[0]?.ID;
        return mine.length;
      })
      .toBe(1);
    const message = await fetch(
      inbox + "/api/v1/message/" + encodeURIComponent(messageId!),
      { redirect: "error" },
    );
    const { HTML, Subject } = (await message.json()) as {
      HTML: string;
      Subject: string;
    };
    expect(Subject.includes(school.name)).toBe(true);
    const link = HTML.match(
      /href="([^"]+\/organization\/join\/invite\?token=[^"]+)"/u,
    )?.[1];
    if (!link || !sent) throw Error("No invitation link in the captured email");
    const url = new URL(link);
    expect(["127.0.0.1", "localhost"].includes(url.hostname)).toBe(true);
    expect(url.port).toBe(new URL(page.url()).port);
    expect(url.searchParams.get("token") === sent.token).toBe(true);
    expect([...url.searchParams.keys()]).toEqual(["token"]);
    await page.goto(url.pathname + url.search);
    await expect(
      page.getByRole("button", { name: "Switch account" }),
    ).toBeVisible();
    await expect(page.getByRole("main")).not.toContainText(student.email);
    await page.getByRole("button", { name: "Switch account" }).click();
    await expect(page).toHaveURL(
      (u) =>
        u.pathname === "/login" &&
        u.searchParams.get("redirect") === url.pathname + url.search,
    );
    await loginWithEmail(page, student.email, url.pathname + url.search);
    await page.getByRole("button", { name: "Accept Invitation" }).click();
    await expect(
      page.getByText("Welcome to " + school.name + "!"),
    ).toBeVisible();
    await expect(page).toHaveURL(new RegExp(path + "(?:\\?|$)"));
    await page.goto(url.pathname + url.search);
    await expect(
      page.getByRole("link", { name: "Open organization" }),
    ).toHaveAttribute("href", path);
    const member = await admin
      .from("organization_members")
      .select("role,status")
      .eq("organization_id", organizationId)
      .eq("user_id", student.id)
      .single();
    expect(member.data).toEqual({ role: "member", status: "active" });
  } finally {
    await page.close();
    await school.cleanup();
    if (messageId) {
      const cleanup = await fetch(inbox + "/api/v1/messages", {
        method: "DELETE",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ IDs: [messageId] }),
      });
      expect(cleanup.ok).toBe(true);
    }
  }
});
