import { test, expect, type Page } from "@playwright/test";

const origin = "https://lets-assist.com";

async function expectPage(page: Page, tag: string, path: string) {
  await expect(page.locator("html")).toHaveAttribute("lang", tag);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    origin + path,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}

test("language picker keeps the FAQ location and exposes equivalent pages", async ({
  page,
}) => {
  await page.goto("/faq?source=sample#main-content");
  await page.getByRole("button", { name: "Language (English)" }).click();
  await page.getByRole("menuitemradio", { name: "Español" }).click();
  await expect(page).toHaveURL(/\/es\/faq\?source=sample#main-content$/);
  await expectPage(page, "es", "/es/faq");
  await expect(
    page.getByRole("heading", { name: "Preguntas frecuentes", level: 1 }),
  ).toBeVisible();
  for (const [tag, path] of [
    ["en", "/faq"],
    ["es", "/es/faq"],
    ["zh-Hans", "/zh/faq"],
    ["x-default", "/faq"],
  ]) {
    await expect(page.locator(`link[hreflang="${tag}"]`)).toHaveAttribute(
      "href",
      origin + path,
    );
  }
  await page.getByRole("button", { name: "Idioma (Español)" }).click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expectPage(page, "zh-Hans", "/zh/faq");
  await expect(
    page.getByRole("heading", { name: "常见问题", level: 1 }),
  ).toBeVisible();
  const first = page.getByRole("button", { name: "Let's Assist 是什么？" });
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
});

for (const [lang, tag, browse, heading, join, create, login] of [
  [
    "es",
    "es",
    "Ver proyectos",
    "Próximos proyectos de voluntariado",
    "Inscribirme como voluntario",
    "Crear una cuenta",
    "Iniciar sesión",
  ],
  [
    "zh",
    "zh-Hans",
    "浏览志愿项目",
    "即将开展的志愿服务项目",
    "报名成为志愿者",
    "创建账号",
    "登录",
  ],
]) {
  test(`mobile volunteer journey in ${lang}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    const response = await page.goto("/" + lang);
    expect(response?.status()).toBe(200);
    expect(await response?.text()).toContain(`<html lang="${tag}"`);
    await expectPage(page, tag, "/" + lang);
    await page
      .getByRole("main")
      .getByRole("link", { name: browse, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: heading }),
    ).toBeVisible();
    await expectPage(page, tag, "/" + lang + "/projects");
    await page
      .getByRole("main")
      .getByRole("link", { name: join, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: create }),
    ).toBeVisible();
    await expectPage(page, tag, "/signup");
    await page.goto("/login?lang=" + lang + "&redirect=%2Fprojects%2Fcreate");
    await expect(
      page.getByRole("heading", { level: 1, name: login, exact: true }),
    ).toBeVisible();
    await expectPage(page, tag, "/login");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });
}

test("unsupported language prefixes have no public page", async ({
  request,
}) => {
  const response = await request.get("/invalid-locale/faq");
  expect(response.status()).toBe(404);
});

test("guest filters survive the language switch without entering the URL", async ({
  page,
}) => {
  await page.goto("/es/projects");
  await page
    .getByRole("searchbox", { name: "Buscar proyectos" })
    .fill("sample garden");
  await page.getByRole("button", { name: "Idioma (Español)" }).click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expect(page).toHaveURL(/\/zh\/projects$/);
  await expect(page.getByRole("searchbox", { name: "搜索项目" })).toHaveValue(
    "sample garden",
  );
});

test("signup instructions retain language without indexing volunteer details", async ({
  page,
}) => {
  await page.goto("/signup/success?lang=es&email=example%40local.test");
  await expect(
    page.getByRole("heading", { name: "Revisa tu correo", level: 1 }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "es");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    origin + "/signup/success",
  );
  await page.getByRole("button", { name: "Idioma (Español)" }).click();
  await page.getByRole("menuitemradio", { name: "简体中文" }).click();
  await expect(
    page.getByRole("heading", { name: "请查收邮件", level: 1 }),
  ).toBeVisible();
});
