import { expect, test } from "@playwright/test";
import { loadCsfFeedFixture } from "./feed-fixtures";
import { expectNoHorizontalOverflow, localActors, loginAs } from "./helpers";

test("personal content controls show real plugin surfaces and a stale tab cannot reverse another choice", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { admin } = await loadCsfFeedFixture();
  const account = await admin
    .from("profiles")
    .select("id")
    .eq("email", localActors.member.email)
    .single();
  if (account.error || !account.data) throw Error("Missing synthetic person");
  const id = account.data.id;
  const preferences = () => admin.from("user_plugin_display_preferences");
  const saved = async () => {
    const row = await preferences()
      .select("show_plugin_content,hidden_plugin_keys")
      .eq("user_id", id)
      .maybeSingle();
    if (row.error) throw Error("Cannot read local display preferences");
    return row.data;
  };
  const before = await saved();
  try {
    expect((await preferences().delete().eq("user_id", id)).error).toBeNull();
    await page.setViewportSize({ width: 320, height: 740 });
    await loginAs(page, "member", "/account/plugins");
    const main = page.getByRole("main");
    const chapter = main.getByRole("switch", { name: "DVHS CSF", exact: true });
    const all = main.getByRole("switch", { name: /Show organization content/ });
    await expect(chapter).toBeChecked();
    await expect(chapter).toHaveAccessibleDescription(/Home feed/);
    await expectNoHorizontalOverflow(page);
    await chapter.click();
    await expect(chapter).not.toBeChecked();
    await expect(chapter).toBeEnabled();
    const individuallyHidden = await saved();
    expect(individuallyHidden?.hidden_plugin_keys).toHaveLength(1);
    await all.click();
    await expect(all).not.toBeChecked();
    await expect(chapter).toBeDisabled();
    await expect(main.getByText(/Hidden individually/)).toBeVisible();
    expect(await saved()).toEqual({
      ...individuallyHidden,
      show_plugin_content: false,
    });
    await all.click();
    await expect(chapter).toBeEnabled();
    await expect(chapter).not.toBeChecked();
    expect(
      (
        await preferences()
          .update({ show_plugin_content: false })
          .eq("user_id", id)
      ).error,
    ).toBeNull();
    await chapter.click();
    await expect(main.getByText("Check your saved choices")).toBeVisible();
    expect(await saved()).toEqual({
      ...individuallyHidden,
      show_plugin_content: false,
    });
    await main.getByRole("button", { name: "Reload settings" }).click();
    await expect(all).not.toBeChecked();
    await all.click();
    await expect(chapter).toBeEnabled();
    await chapter.click();
    await expect(chapter).toBeChecked();
    await expect(chapter).toBeEnabled();
    expect(await saved()).toEqual({
      show_plugin_content: true,
      hidden_plugin_keys: [],
    });
    await expectNoHorizontalOverflow(page);
    await page.goto("/home");
    await expect(
      page.getByRole("link", { name: "Open DVHS CSF", exact: true }),
    ).toBeVisible();
  } finally {
    const cleanup = before
      ? await preferences().upsert(
          { user_id: id, ...before },
          { onConflict: "user_id" },
        )
      : await preferences().delete().eq("user_id", id);
    expect(cleanup.error).toBeNull();
  }
});
