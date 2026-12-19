import { expect, test } from "@playwright/test";
import { withLocalClub } from "./organization-fixture";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { loginAs, localActors, expectNoHorizontalOverflow } from "./helpers";

test("organizers find open spots, keep pending seats, and review an unsent invitation on a phone", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { admin } = await loadCsfFeedFixture();
  const member = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (!member.data || member.error)
    throw new Error("Missing fictional volunteer");
  const userId = member.data.id;
  await withLocalClub(async ({ id, path, projectIds }) => {
    const [pantry, table, unlisted] = projectIds;
    const smallShift = await admin
      .from("projects")
      .select("schedule")
      .eq("id", table)
      .single();
    expect(smallShift.error).toBeNull();
    expect(
      (
        await admin
          .from("projects")
          .update({
            schedule: {
              oneTime: { ...smallShift.data?.schedule.oneTime, volunteers: 1 },
            },
          })
          .eq("id", table)
      ).error,
    ).toBeNull();
    expect(
      (
        await admin
          .from("projects")
          .update({ pause_signups: true })
          .eq("id", unlisted)
      ).error,
    ).toBeNull();
    const inserted = await admin.from("project_signups").insert(
      [pantry, table].map((project_id) => ({
        user_id: userId,
        project_id,
        status: "pending",
        schedule_id: "oneTime",
      })),
    );
    expect(inserted.error).toBeNull();
    try {
      await page.setViewportSize({ width: 320, height: 750 });
      await loginAs(page, "admin", path);
      const main = page.getByRole("main");
      const invites = main.getByRole("link", {
        name: /^Plan an invitation for/,
      });
      await expect(
        main.getByText("7 spots open", { exact: true }),
      ).toBeVisible();
      await expect(
        main.getByText("No open spots", { exact: true }),
      ).toBeVisible();
      await expect(invites).toHaveCount(1);
      await expect(invites).toHaveAttribute(
        "href",
        "/organization/" + id + "/outreach?project=" + pantry,
      );
      await expectNoHorizontalOverflow(page);
      await page.goto(path + "?tab=projects");
      const filter = main.getByRole("button", { name: "Open spots only" });
      await expect(filter).toHaveAttribute("aria-pressed", "false");
      await expect(main.getByText(/Signups paused/)).toBeVisible();
      await filter.click();
      await expect(filter).toHaveAttribute("aria-pressed", "true");
      await expect(main.getByText("1 of 3 projects")).toBeVisible();
      await expect(
        main.getByText("Member welcome table", { exact: true }),
      ).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await invites.click();
      await expect(main.getByLabel("Published event")).toHaveValue(pantry);
      const preview = main.getByRole("button", {
        name: "Preview announcement",
      });
      await expect(preview).toBeDisabled();
      await main.getByRole("checkbox", { name: "Current members" }).click();
      const checkAudience = main.getByRole("button", {
        name: "Check audience",
      });
      const history = main.getByRole("tab", { name: "History" });
      const compose = main.getByRole("tab", { name: "Announcement" });
      const subject = main.getByLabel("Subject (optional)");
      const detail = main.getByLabel("Message (optional)");
      await subject.fill("Riverside pantry helpers");
      await detail.fill("Bring your own water bottle.");
      await checkAudience.click();
      await expect(
        main.getByText(/0 eligible recipients at last check/),
      ).toBeVisible();
      await history.click();
      await expect(main.getByText(/No announcements yet/)).toBeVisible();
      await compose.click();
      await expect(subject).toHaveValue("Riverside pantry helpers");
      await expect(detail).toHaveValue("Bring your own water bottle.");
      await preview.click();
      await expect(
        main.getByRole("heading", { name: "Review announcement" }),
      ).toBeVisible();
      await expect(main.getByText("0 eligible recipients")).toBeVisible();
      await expect(
        main.getByRole("button", { name: "Confirm and queue" }),
      ).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await history.click();
      await expect(main.getByText("Draft", { exact: true })).toBeVisible();
      await expect(main.getByText("Confirmed", { exact: true })).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await main.getByRole("button", { name: "Return to review" }).click();
      await expect(main.getByText("0 eligible recipients")).toBeVisible();
      await main.getByRole("tab", { name: "Contacts" }).click();
      const file = main.getByLabel("Contact list");
      const list = {
        name: "fictional.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          "email\nhelper@example.org\nhelper@example.org\nbad\n",
        ),
      };
      const previewContacts = main.getByRole("button", {
        name: "Preview contacts",
      });
      await file.setInputFiles(list);
      await previewContacts.click();
      const imported = main.getByRole("button", { name: "Confirm import" });
      await expect(imported).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      await main.getByRole("button", { name: "Discard preview" }).click();
      await expect(previewContacts).toBeDisabled();
      await file.setInputFiles(list);
      await previewContacts.click();
      await main
        .getByRole("checkbox", { name: /These contacts agreed/ })
        .click();
      await imported.click();
      await expect(
        main.getByText(/Import receipt for 1 new contact/),
      ).toBeVisible();
      await compose.click();
      await expect(subject).toHaveValue("Riverside pantry helpers");
      await expect(detail).toHaveValue("Bring your own water bottle.");
      await main
        .getByRole("checkbox", { name: "Imported contact list" })
        .click();
      await checkAudience.click();
      await expect(
        main.getByText(/1 eligible recipient at last check/),
      ).toBeVisible();
      await preview.click();
      await expect(main.getByText("1 eligible recipient")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(main.getByText(/Email dispatch is paused/)).toBeVisible();
      const queue = main.getByRole("button", { name: "Confirm and queue" });
      let confirmations = 0;
      page.on("request", (request) => {
        if (
          request.method() === "POST" &&
          request.postData()?.includes("campaignId")
        )
          confirmations++;
      });
      await queue.evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
      await expect(main.getByText("1 email queued.")).toBeVisible();
      await expect(main.getByText("Confirmed", { exact: true })).toHaveCount(1);
      const outcome = main
        .getByRole("listitem")
        .filter({ hasText: "Confirmed" });
      await expect(
        outcome
          .getByText("Pending", { exact: true })
          .locator("..")
          .getByRole("definition"),
      ).toHaveText("1");
      await expect(
        outcome
          .getByText("Delivered", { exact: true })
          .locator("..")
          .getByRole("definition"),
      ).toHaveText("0");
      expect(confirmations).toBe(1);
      await expectNoHorizontalOverflow(page);
      await compose.click();
      await expect(subject).toHaveValue("");
      await main
        .getByRole("checkbox", { name: "Imported contact list" })
        .click();
      await checkAudience.click();
      await expect(
        main.getByText(/0 eligible recipients at last check/),
      ).toBeVisible();
    } finally {
      expect(
        (
          await admin
            .from("project_signups")
            .delete()
            .eq("user_id", userId)
            .in("project_id", [pantry, table])
        ).error,
      ).toBeNull();
    }
  });
});
