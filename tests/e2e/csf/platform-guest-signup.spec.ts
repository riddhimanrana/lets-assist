import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoBrowserFailures, watchBrowserFailures } from "./helpers";

test("a guest submits custom answers once and sees how to cancel", async ({
  page,
}) => {
  const failures = watchBrowserFailures(page);
  const { admin, organizationAdminUserId } = await loadCsfFeedFixture();
  const id = randomUUID();
  const created = await admin.from("projects").insert({
    id,
    creator_id: organizationAdminUserId,
    title: "Fictional guest project " + id,
    description: "Local test of a volunteer signup with a required question.",
    location: "Fictional community center",
    event_type: "oneTime",
    verification_method: "signup-only",
    require_login: false,
    visibility: "public",
    workflow_status: "published",
    status: "upcoming",
    project_timezone: "America/Los_Angeles",
    schedule: {
      oneTime: {
        date: `${new Date().getUTCFullYear() + 1}-06-15`,
        startTime: "10:00",
        endTime: "12:00",
        volunteers: 5,
      },
    },
    signup_form_schema: {
      version: 1,
      sections: [
        {
          fields: [
            {
              key: "task",
              type: "text",
              label: "Preferred task",
              required: true,
            },
          ],
        },
      ],
    },
  });
  expect(created.error).toBeNull();
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/projects/" + id);
    const main = page.getByRole("main");
    await main.getByRole("button", { name: "Sign up", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Quick sign up" });
    await form.getByLabel("Full name").fill("Fictional Volunteer");
    await form
      .getByLabel("Email", { exact: true })
      .fill(`guest.${id}@local.test`);
    await form.getByRole("button", { name: "Continue", exact: true }).click();
    const submit = form.getByRole("button", { name: "Submit", exact: true });
    await submit.click();
    await expect(form.getByText("This is a required question")).toBeVisible();
    await form.getByLabel(/Preferred task/).fill("Setup");
    await submit.click();
    await expect(form).toBeHidden();
    await expect(
      main.getByText(/To cancel, use your emailed guest profile link/),
    ).toBeVisible();
    await expect(
      main.getByRole("button", { name: "Cancel signup" }),
    ).toHaveCount(0);
    const saved = await admin
      .from("project_signups")
      .select("response_data, status, anonymous_id, user_id")
      .eq("project_id", id);
    expect(saved.error).toBeNull();
    expect(saved.data).toHaveLength(1);
    expect(saved.data![0]).toMatchObject({
      response_data: { task: "Setup" },
      status: "approved",
      user_id: null,
    });
    expect(saved.data![0].anonymous_id).toBeTruthy();
    expectNoBrowserFailures(failures);
  } finally {
    const removed = await admin.from("projects").delete().eq("id", id);
    expect(removed.error).toBeNull();
  }
});
