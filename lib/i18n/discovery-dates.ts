import { localeTag, type Locale } from "./locale";

export function discoveryDate(date: Date, locale: Locale, includeYear = false) {
  return date.toLocaleDateString(localeTag(locale), {
    month: "short",
    day: "numeric",
    year: includeYear ? "numeric" : undefined,
  });
}

export function discoveryDateRange(
  from: Date,
  to: Date,
  locale: Locale,
  showYear = false,
) {
  const spansYears = from.getFullYear() !== to.getFullYear();
  const start = discoveryDate(
    from,
    locale,
    spansYears || (showYear && locale === "zh"),
  );
  const end = discoveryDate(
    to,
    locale,
    spansYears || (showYear && locale !== "zh"),
  );
  if (locale === "zh") return `${start}至${end}`;
  if (locale === "es") return `${start} al ${end}`;
  return `${start} - ${end}`;
}
