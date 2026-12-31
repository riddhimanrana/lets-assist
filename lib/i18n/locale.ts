import {
  languageTags,
  localizedPages,
  publicOrigin,
  translatedPath,
} from "./public-routes.mjs";
export {
  localizedPages,
  publicOrigin,
  languageAlternates,
} from "./public-routes.mjs";
export type Locale = keyof typeof languageTags;
export const locales = Object.keys(languageTags) as Locale[];

export function parseLocale(value: unknown): Locale {
  return value === "es" || value === "zh" ? value : "en";
}

export function localeTag(locale: Locale) {
  return languageTags[locale];
}

export function localeFromPath(pathname: string): Locale {
  return parseLocale(/^\/(es|zh)(?:\/|$)/.exec(pathname)?.[1]);
}

export function stripLocale(pathname: string): string {
  return pathname.replace(/^\/(?:es|zh)(?=\/|$)/, "") || "/";
}

export function isAuthPage(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/signup/success"
  );
}

// Public translations have their own URLs. Account entry points keep their
// existing routes so invitation and sign-in continuations use the same handlers.
export function localizedHref(href: string, locale: Locale): string {
  const path = href.split(/[?#]/, 1)[0];
  if (isAuthPage(path)) {
    const url = new URL(href, publicOrigin);
    if (locale === "en") url.searchParams.delete("lang");
    else url.searchParams.set("lang", locale);
    return path + url.search + url.hash;
  }
  const base = stripLocale(path);
  if (!localizedPages.some((page) => page === base)) return href;
  const suffix = href.slice(path.length);
  const omitTestimonials =
    base === "/" && locale !== "en" && suffix.endsWith("#testimonials");
  return (
    translatedPath(base, locale) +
    (omitTestimonials ? suffix.slice(0, -"#testimonials".length) : suffix)
  );
}
