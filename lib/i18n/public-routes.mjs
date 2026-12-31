// Shared by Next's page metadata, language picker and the sitemap build.
export const publicOrigin = "https://lets-assist.com";
export const languageTags = /** @type {const} */ ({
  en: "en",
  es: "es",
  zh: "zh-Hans",
});
export const localizedPages = /** @type {const} */ (["/", "/projects", "/faq"]);

/**
 * @param {string} path
 * @param {keyof typeof languageTags} locale
 */
export function translatedPath(path, locale) {
  if (locale === "en") return path;
  return "/" + locale + (path === "/" ? "" : path);
}

export const publicTranslations = localizedPages.map((path) => {
  const translations = Object.entries(languageTags).map(([locale, tag]) => ({
    path: translatedPath(
      path,
      /** @type {keyof typeof languageTags} */ (locale),
    ),
    tag,
  }));
  const languages = Object.fromEntries(
    [...translations, { path, tag: "x-default" }].map((entry) => [
      entry.tag,
      publicOrigin + entry.path,
    ]),
  );
  return { translations, languages };
});

/** @param {string} path */
export function languageAlternates(path) {
  return publicTranslations.find(({ translations }) =>
    translations.some((entry) => entry.path === path),
  )?.languages;
}
