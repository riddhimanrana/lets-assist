import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Locale } from "@/lib/i18n/locale";

let signedIn = false;
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: signedIn ? { id: "volunteer" } : null }),
}));
mock.module("@/components/projects/ProjectsInfiniteScroll", () => ({
  ProjectsInfiniteScroll: ({ locale }: { locale: Locale }) => (
    <div data-testid="public-project-feed" data-locale={locale} />
  ),
}));
mock.module("./UserProjects", () => ({
  default: () => <div data-testid="my-projects" />,
}));

const { ProjectsPageContent } = await import("./ProjectsPageContent");
const { default: ProjectsPage } = await import("./page");

test("visitors see real public projects without an example project card", async () => {
  const html = renderToStaticMarkup(await ProjectsPage());
  const feedIndex = html.indexOf('data-testid="public-project-feed"');

  expect(html).toContain("Upcoming volunteer projects");
  expect(html).toContain('data-locale="en"');
  expect(html).toContain('href="/signup"');
  expect(html).toContain('href="/organization"');
  expect(html).toContain('href="/signup?redirect=%2Fprojects%2Fcreate"');
  expect(html).not.toContain('aria-label="Example project"');
  expect(html).not.toContain("Example project");
  expect(html).not.toContain("Park cleanup");
  expect(feedIndex).toBeGreaterThan(0);
  expect(html).not.toMatch(/(?:over 1000 volunteers|36 more upcoming)/iu);
});

for (const [locale, heading, nav, open] of [
  [
    "es",
    "Próximos proyectos de voluntariado",
    "Cómo empezar",
    "Proyectos públicos con plazas disponibles",
  ],
  ["zh", "即将开展的志愿服务项目", "如何参与", "开放报名的公开项目"],
] as const) {
  test(`public discovery in ${locale} keeps the signup destination and feed language`, () => {
    const html = renderToStaticMarkup(<ProjectsPageContent locale={locale} />);
    expect(html).toContain(heading);
    expect(html).toContain(`aria-label="${nav}"`);
    expect(html).toContain(open);
    expect(html).toContain('href="#open-projects"');
    expect(html).toContain('href="/organization"');
    expect(html).toContain(`href="/signup?lang=${locale}"`);
    expect(html).toContain(
      `href="/signup?redirect=%2Fprojects%2Fcreate&amp;lang=${locale}"`,
    );
    expect(html).toContain(`data-locale="${locale}"`);
    expect(html).not.toContain("Upcoming volunteer projects");
  });
}

test("the signed-in English route still shows the volunteer's own projects", async () => {
  signedIn = true;
  try {
    const html = renderToStaticMarkup(await ProjectsPage());
    expect(html).toContain('data-testid="my-projects"');
    expect(html).not.toContain("public-project-feed");
  } finally {
    signedIn = false;
  }
});
