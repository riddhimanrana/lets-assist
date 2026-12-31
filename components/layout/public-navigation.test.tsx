import { beforeEach, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Locale } from "@/lib/i18n/locale";

let pathname = "/";
let search = "";
let changeLanguage: (value: Locale) => void;
let selected: Locale | undefined;
mock.module("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));
mock.module("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false }),
}));
mock.module("@/hooks/useUserProfile", () => ({
  useUserProfile: () => ({ profile: null, loading: false }),
}));
mock.module("@/app/logout/actions", () => ({
  logout: async () => ({ success: true }),
}));
mock.module("@/components/notifications/NotificationPopover", () => ({
  NotificationPopover: () => null,
}));

// Render the portal contents inline and capture the choice handler the menu receives.
const inline = ({ children }: { children: ReactNode }) => <>{children}</>;
const dropdown = await import("@/components/ui/dropdown-menu");
mock.module("@/components/ui/dropdown-menu", () => ({
  ...dropdown,
  DropdownMenuContent: inline,
  DropdownMenuItem: inline,
  DropdownMenuRadioGroup: ({
    children,
    value,
    onValueChange,
  }: {
    children: ReactNode;
    value: Locale;
    onValueChange: typeof changeLanguage;
  }) => {
    selected = value;
    changeLanguage = onValueChange;
    return <>{children}</>;
  },
  DropdownMenuRadioItem: ({
    children,
    lang,
  }: {
    children: ReactNode;
    lang: string;
  }) => <span lang={lang}>{children}</span>,
}));

const { LocaleDocument } = await import("@/lib/i18n/use-locale");
const { default: Navbar } = await import("./Navbar");
const { ThemeProvider } = await import("@/components/theme/theme-provider");
const { Footer } = await import("./Footer");
const { SkipToContentLink } = await import("./SkipToContentLink");
const { LanguageSwitcher } = await import("./LanguageSwitcher");

beforeEach(() => {
  pathname = "/";
  search = "";
  selected = undefined;
});

function renderPage() {
  return renderToStaticMarkup(
    <LocaleDocument className="">
      <body>
        <ThemeProvider>
          <SkipToContentLink />
          <Navbar />
          <Footer currentYear={2042} />
        </ThemeProvider>
      </body>
    </LocaleDocument>,
  );
}

test("both footer layouts render the year supplied by the server", () => {
  expect(renderPage().match(/© 2042 Tulip Coaching LLC/g)).toHaveLength(2);
});

test.each([
  [
    "en",
    [
      "Primary",
      "Toggle theme",
      "Legal and policies",
      "Email",
      "System status: Checking",
      "Language (English)",
    ],
    [
      "Upcoming projects",
      "Login",
      "Create account",
      "Skip to content",
      "Privacy",
    ],
  ],
  [
    "es",
    [
      "Principal",
      "Cambiar tema",
      "Información legal y políticas",
      "Correo electrónico",
      "Estado del sistema: Comprobando",
      "Idioma (Español)",
    ],
    [
      "Próximos proyectos",
      "Iniciar sesión",
      "Crear cuenta",
      "Saltar al contenido",
      "Privacidad",
    ],
  ],
  [
    "zh",
    [
      "主导航",
      "切换主题",
      "法律与政策",
      "电子邮件",
      "系统状态：正在检查",
      "语言 (简体中文)",
    ],
    ["即将开始的项目", "登录", "创建账号", "跳到主要内容", "隐私政策"],
  ],
] as const)(
  "guest navigation and footer render %s labels and routes",
  (locale, labels, text) => {
    const prefix = locale === "en" ? "" : "/" + locale;
    const query = locale === "en" ? "" : "?lang=" + locale;
    pathname = prefix + "/faq";
    const html = renderPage();
    for (const label of labels) expect(html).toContain(`aria-label="${label}"`);
    for (const label of text) expect(html).toContain(label);
    expect(html).toContain("Tulip Coaching LLC");
    for (const href of [
      prefix + "/projects",
      "/organization",
      "/login" + query,
      "/signup" + query,
      "#main-content",
      "/privacy",
    ]) {
      expect(html).toContain(`href="${href}"`);
    }
    const current = html.match(/<a[^>]*aria-current="page"[^>]*>/gu) ?? [];
    expect(current).toHaveLength(1);
    expect(current[0]).toContain(`href="${pathname}"`);
    expect(html.split("<footer")[1]).toContain(`href="${prefix || "/"}"`);
    expect(selected).toBe(locale);
  },
);

test("the switcher names each language in its own language on the supported public pages", () => {
  for (const path of [
    "/",
    "/es",
    "/zh",
    "/projects",
    "/es/projects",
    "/faq",
    "/zh/faq",
    "/login",
    "/signup",
    "/signup/success",
  ]) {
    const html = renderToStaticMarkup(<LanguageSwitcher pathname={path} />);
    const buttons = html.match(/<button[^>]*>/gu) ?? [];
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain('aria-haspopup="menu"');
    expect(buttons[0]).toContain('aria-expanded="false"');
    expect(buttons[0]).toContain("size-11");
    expect(html).toContain('lang="en">English');
    expect(html).toContain('lang="es">Español');
    expect(html).toContain('lang="zh-Hans">简体中文');
    expect(html).not.toContain("href=");
  }
  for (const path of [
    "/account",
    "/home",
    "/projects/example",
    "/es/faq/more",
    "/organization",
    "/login/callback",
    "/zh/login",
  ]) {
    expect(renderToStaticMarkup(<LanguageSwitcher pathname={path} />)).toBe("");
  }
});

test.each([
  [
    "/es/projects",
    "es",
    "zh",
    "?q=fictional&day=1&day=2",
    "/zh/projects?q=fictional&day=1&day=2",
  ],
  ["/zh", "zh", "en", "?group=fictional", "/?group=fictional"],
  [
    "/signup",
    "en",
    "es",
    "?invite=fictional",
    "/signup?invite=fictional&lang=es",
  ],
  [
    "/login",
    "es",
    "en",
    "?lang=es&next=%2Ffictional",
    "/login?next=%2Ffictional",
  ],
] as const)(
  "switching language on %s retains the current query and fragment only on selection",
  (path, language, next, params, target) => {
    pathname = path;
    search = params;
    const html = renderPage();
    expect(selected).toBe(language);
    expect(html).not.toContain("fictional");
    const assign = mock((_href: string) => {});
    const previousWindow = Object.getOwnPropertyDescriptor(
      globalThis,
      "window",
    );
    try {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
          location: { pathname: path, search, hash: "#section", assign },
        },
      });
      changeLanguage(language);
      expect(assign).not.toHaveBeenCalled();
      changeLanguage(next);
      expect(assign.mock.calls).toEqual([[target + "#section"]]);
    } finally {
      if (previousWindow)
        Object.defineProperty(globalThis, "window", previousWindow);
      else Reflect.deleteProperty(globalThis, "window");
    }
  },
);
