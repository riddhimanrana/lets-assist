import { localeTag, localizedHref, publicOrigin, type Locale } from "./locale";

export function StructuredData({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{
        __html: JSON.stringify({
          "@context": "https://schema.org",
          ...data,
        }).replace(/</g, "\\u003c"),
      }}
    />
  );
}

export function WebsiteData({ locale }: { locale: Locale }) {
  return (
    <StructuredData
      data={{
        "@type": "WebSite",
        name: "Let's Assist",
        url: publicOrigin + localizedHref("/", locale),
        inLanguage: localeTag(locale),
        publisher: {
          "@type": "Organization",
          name: "Let's Assist",
          url: publicOrigin + "/",
        },
      }}
    />
  );
}
