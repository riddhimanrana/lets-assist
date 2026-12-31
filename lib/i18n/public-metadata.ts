import type { Metadata } from "next";
import {
  isAuthPage,
  languageAlternates,
  localizedHref,
  publicOrigin,
  type Locale,
} from "./locale";

const socialLocales = { en: "en_US", es: "es_ES", zh: "zh_CN" } as const;

export function publicMetadata(
  path: string,
  title: string,
  description: string,
  locale: Locale = "en",
): Metadata {
  const canonical =
    publicOrigin + (isAuthPage(path) ? path : localizedHref(path, locale));
  const languages = languageAlternates(path);
  const fullTitle = path === "/" ? title : title + " - Let's Assist";
  return {
    title: { absolute: fullTitle },
    description,
    alternates: { canonical, ...(languages ? { languages } : {}) },
    openGraph: {
      type: "website",
      siteName: "Let's Assist",
      title: fullTitle,
      description,
      url: canonical,
      locale: socialLocales[locale],
      images: [
        {
          url: publicOrigin + "/opengraph-image",
          width: 1200,
          height: 630,
          alt: "Let's Assist",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [publicOrigin + "/opengraph-image"],
    },
  };
}

export const projectMetadata = {
  en: publicMetadata(
    "/projects",
    "Volunteer Projects",
    "Find upcoming volunteer opportunities, compare shifts and sign up for a project in your community.",
  ),
  es: publicMetadata(
    "/projects",
    "Proyectos de voluntariado",
    "Encuentra oportunidades de voluntariado, compara horarios e inscríbete en un proyecto de tu comunidad.",
    "es",
  ),
  zh: publicMetadata(
    "/projects",
    "志愿服务项目",
    "查找附近的志愿服务机会，比较活动时间并报名参加适合你的项目。",
    "zh",
  ),
};
