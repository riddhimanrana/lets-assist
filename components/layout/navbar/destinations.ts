import { localizedHref, stripLocale, type Locale } from "@/lib/i18n/locale";
import { navigation } from "@/lib/i18n/navigation";

export type NavDestination = readonly [label: string, href: string];

// Members return Home at `/home`; `/projects` is their own project list.
// Visitors discover upcoming projects at `/projects`.
export const memberLinks = [
  ["Home", "/home"],
  ["Volunteer dashboard", "/dashboard"],
  ["My projects", "/projects"],
  ["Organizations", "/organization"],
] as const satisfies readonly NavDestination[];

export function getPublicNavigation(locale: Locale) {
  const copy = navigation[locale];
  const home = localizedHref("/", locale);
  const publicLinks: NavDestination[] = [
    [copy.projects, localizedHref("/projects", locale)],
    [copy.organizations, "/organization"],
    [copy.faq, localizedHref("/faq", locale)],
  ];
  const featureLinks = [
    { ...copy.features.journey, href: home + "#journey" },
    { ...copy.features.tooling, href: home + "#org-tooling" },
    { ...copy.features.checkIn, href: home + "#check-in" },
    ...(locale === "en"
      ? [{ ...copy.features.testimonials, href: home + "#testimonials" }]
      : []),
  ];
  return { home, publicLinks, featureLinks };
}

/** A destination stays active on its own page and on the pages nested under it. */
export function isActiveDestination(pathname: string, href: string) {
  const path = stripLocale(pathname);
  const target = stripLocale(href);
  return path === target || (target !== "/" && path.startsWith(`${target}/`));
}
