// Only stable, public entry points belong in the search index. Review new
// public routes here rather than automatically publishing every app page.
const publicPaths = [
  "/",
  "/acknowledgements",
  "/contact",
  "/faq",
  "/help",
  "/login",
  "/organization",
  "/privacy",
  "/projects",
  "/signup",
  "/terms",
];

const publicPathSet = new Set(publicPaths);

/** @type {import('next-sitemap').IConfig} */
export default {
  siteUrl: "https://lets-assist.com/",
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
      alternateRefs: config.alternateRefs ?? [],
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
