import {
  languageAlternates,
  publicOrigin,
  publicTranslations,
} from "./lib/i18n/public-routes.mjs";

// Only stable, public entry points belong in the search index. Review new
// public routes here rather than automatically publishing every app page.
const publicPaths = [
  ...publicTranslations.flatMap(({ translations }) =>
    translations.map(({ path }) => path),
  ),
  "/acknowledgements",
  "/contact",
  "/help",
  "/login",
  "/organization",
  "/privacy",
  "/signup",
  "/terms",
].sort();

const publicPathSet = new Set(publicPaths);

/** @type {import('next-sitemap').IConfig} */
export default {
  siteUrl: publicOrigin,
  autoLastmod: false,
  generateIndexSitemap: false,
  generateRobotsTxt: true,
  outDir: "./public",

  // This guard applies to manifest routes as well as the explicit additions.
  transform: async (config, path) => {
    if (!publicPathSet.has(path)) return null;

    return {
      loc: path,
      lastmod: config.autoLastmod ? new Date().toISOString() : undefined,
      changefreq: config.changefreq,
      priority: config.priority,
      alternateRefs: Object.entries(languageAlternates(path) ?? {}).map(
        ([hreflang, href]) => ({ hreflang, href, hrefIsAbsolute: true }),
      ),
      trailingSlash: config.trailingSlash,
    };
  },

  // App Router pages may not appear in the build's static route manifest.
  additionalPaths: async (config) =>
    Promise.all(publicPaths.map((path) => config.transform(config, path))),

  robotsTxtOptions: {
    policies: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/api/",
          "/auth/",
          "/error",
          "/admin",
          "/account",
          "/dashboard",
          "/logout",
        ],
      },
    ],
  },
};
