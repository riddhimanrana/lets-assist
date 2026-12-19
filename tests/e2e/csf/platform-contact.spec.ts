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

test.use({
  viewport: { width: 320, height: 740 },
  contextOptions: { reducedMotion: "reduce" },
});

test("a group can review, edit and copy without sending data or losing its reply address", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {
          throw new Error("Clipboard unavailable");
        },
      },
    });
  });
  const network: string[] = [];
  page.on("request", (request) => {
    if (
      request.url().includes("fictional-setup") ||
      request.postData()?.includes("fictional-setup")
    )
      network.push(request.method());
  });
  await page.goto("/contact");
  const main = page.getByRole("main");
  await expectNoHorizontalOverflow(page);
  await expect(
    main.getByRole("link", { name: "Sign in to send feedback" }),
  ).toHaveAttribute("href", "/login?redirect=%2Fcontact%23support");
  await main.getByLabel("Your name").fill("Jo Park");
  await main.getByLabel("Reply email").fill("fictional-setup+event@local.test");
  await main.getByLabel("Organization", { exact: true }).fill("River & Hill");
  await main
    .getByLabel("Volunteers per month")
    .selectOption({ label: "Still planning" });
  const goals = main.getByLabel("What would you like help with?");
  await goals.fill("   ");
  const review = main.getByRole("button", { name: "Review email" });
  await review.click();
  await expect(main.getByRole("alert")).toContainText("Describe");
  await expect(goals).toBeFocused();
  await goals.fill("Two shifts & a shared calendar\nVolunteer #1");
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(
    main.getByRole("heading", { name: "Review your email" }),
  ).toBeFocused();
  await expect(main.getByText(/Nothing has been sent/)).toBeVisible();
  const message = main.getByRole("textbox", { name: "Email message" });
  const draft = main.getByRole("link", { name: "Open mail app" });
  const mail = new URL((await draft.getAttribute("href"))!);
  expect(mail.pathname).toBe("contact@lets-assist.com");
  expect(mail.searchParams.get("body")?.replaceAll("\r\n", "\n")).toBe(
    await message.inputValue(),
  );
  await main.getByRole("button", { name: "Copy message" }).click();
  await expect(
    main.getByRole("status").filter({ hasText: "Automatic copy" }),
  ).toBeVisible();
  await expect(message).toBeFocused();
  expect(
    await message.evaluate((node) => {
      const area = node as HTMLTextAreaElement;
      return area.selectionEnd - area.selectionStart === area.value.length;
    }),
  ).toBe(true);
  await expectNoHorizontalOverflow(page);
  await main.getByRole("button", { name: "Edit details" }).click();
  await expect(main.getByLabel("Your name")).toHaveValue("Jo Park");
  await expect(goals).toHaveValue(
    "Two shifts & a shared calendar\nVolunteer #1",
  );
  await goals.fill("人".repeat(900));
  await review.click();
  await expect(message).toHaveValue(
    /Please reply to fictional-setup\+event@local\.test/,
  );
  await expect(draft).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  expect(network).toEqual([]);
  expect(new URL(page.url()).search).toBe("");
  expectNoBrowserFailures(failures);
});

test("a lost response and repeat tap leave one private feedback record without any URL", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { admin } = await loadCsfFeedFixture();
  const title = "Fixture " + randomUUID();
  const details = "Let coordinators pick a backup shift.";
  const email = localActors.member.email;
  const owner = await admin
    .from("profiles")
    .select("id")
    .eq("email", email)
    .single();
  expect(owner.error).toBeNull();
  const query = () =>
    admin
      .from("feedback")
      .select("user_id,email,section,purpose,feedback,page_path,metadata")
      .eq("title", title);
  try {
    await loginAs(
      page,
      "member",
      "/contact?example=fictional-private-link#support",
    );
    await page
      .getByRole("main")
      .getByRole("button", { name: "Suggest a feature" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Subject").fill(title);
    await dialog.getByLabel("Description").fill(details);
    await expect(dialog).toContainText(email);
    await expectNoHorizontalOverflow(page);
    let attempts = 0;
    await page.route("**/contact*", async (route) => {
      const request = route.request();
      if (
        request.method() !== "POST" ||
        !request.headers()["next-action"] ||
        !request.postData()?.includes(title)
      )
        return route.continue();
      attempts++;
      if (attempts === 1) {
        const sent = await route.fetch();
        expect(sent.ok()).toBe(true);
        await sent.dispose();
        return route.abort("failed");
      }
      await route.continue();
    });
    await dialog
      .getByRole("button", { name: "Submit feedback" })
      .evaluate((button) => {
        (button as HTMLButtonElement).click();
        (button as HTMLButtonElement).click();
      });
    await expect(dialog.getByRole("alert")).toContainText("couldn’t confirm");
    expect(attempts).toBe(1);
    await expect(dialog.getByLabel("Description")).toHaveValue(details);
    await expect(dialog.getByLabel("Subject")).toHaveAttribute("readonly", "");
    const saved = await query();
    expect(saved.error).toBeNull();
    expect(saved.data).toEqual([
      {
        user_id: owner.data!.id,
        email,
        section: "idea",
        purpose: "general",
        feedback: details,
        page_path: null,
        metadata: null,
      },
    ]);
    await dialog.getByRole("button", { name: "Retry feedback" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByText("Feedback received", { exact: true }),
    ).toBeVisible();
    expect(attempts).toBe(2);
    expect((await query()).data).toEqual(saved.data);
  } finally {
    const deleted = await admin
      .from("feedback")
      .delete()
      .eq("title", title)
      .eq("user_id", owner.data!.id);
    expect(deleted.error).toBeNull();
  }
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("inert fields and both direct email links remain available", async ({
    page,
  }) => {
    await page.goto("/contact");
    const main = page.getByRole("main");
    await expect(main.getByLabel("Reply email")).toBeDisabled();
    await expect(
      main.getByRole("button", { name: "Review email" }),
    ).toBeDisabled();
    await expect(
      main.getByRole("link", { name: "contact@lets-assist.com" }),
    ).toHaveAttribute("href", "mailto:contact@lets-assist.com");
    await expect(
      main.getByRole("link", { name: "Email support" }),
    ).toHaveAttribute("href", "mailto:support@lets-assist.com");
    await expectNoHorizontalOverflow(page);
  });
});
