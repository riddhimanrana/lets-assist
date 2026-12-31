import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { StructuredData } from "./StructuredData";
import {
  localizedHref,
  locales,
  localeTag,
  parseLocale,
  publicOrigin,
  localizedPages,
} from "./locale";
import { publicMetadata } from "./public-metadata";

for (const locale of locales) {
  for (const page of localizedPages) {
    test(`${locale} metadata for ${page} matches navigation in all languages`, () => {
      const path = localizedHref(page, locale);
      const meta = publicMetadata(page, "Title", "Description", locale);
      expect(meta.alternates?.canonical).toBe(publicOrigin + path);
      expect(meta.openGraph?.url).toBe(publicOrigin + path);
      expect(meta.alternates?.languages?.["x-default"]).toBe(
        publicOrigin + page,
      );
      for (const target of locales) {
        const translated = localizedHref(path, target);
        expect(
          Object.entries(meta.alternates?.languages ?? {}).find(
            ([tag]) => tag === localeTag(target),
          )?.[1],
        ).toBe(publicOrigin + translated);
        expect(localizedHref(translated, locale)).toBe(path);
      }
    });
  }
}

test("locale switches retain sign-in continuations and leave other URLs alone", () => {
  const url = "/login?redirect=%2Fprojects%2Fcreate&lang=zh#form";
  expect(localizedHref(url, "es")).toBe(
    "/login?redirect=%2Fprojects%2Fcreate&lang=es#form",
  );
  expect(localizedHref(url, "en")).toBe(
    "/login?redirect=%2Fprojects%2Fcreate#form",
  );
  expect(localizedHref("/es/projects?location=here#open-projects", "zh")).toBe(
    "/zh/projects?location=here#open-projects",
  );
  for (const path of [
    "/home",
    "/projects/fixture",
    "/account",
    "/esoteric",
    "//example.com",
    "https://example.com/faq",
  ]) {
    expect(localizedHref(path, "es")).toBe(path);
  }
  for (const path of ["/signup", "/login"]) {
    const meta = publicMetadata(path, "Title", "Description", "es");
    expect(meta.alternates).toEqual({ canonical: publicOrigin + path });
    expect(meta.openGraph?.url).toBe(publicOrigin + path);
  }
  expect(parseLocale(["es", "zh"])).toBe("en");
  expect(parseLocale("fr")).toBe("en");
});

test("structured data preserves text without ending the script", () => {
  const name = "</script><script>example</script>";
  const html = renderToStaticMarkup(<StructuredData data={{ name }} />);
  expect(html.match(/<\/script>/g)).toHaveLength(1);
  expect(
    JSON.parse(html.slice(html.indexOf(">") + 1, html.lastIndexOf("<"))).name,
  ).toBe(name);
});

test("testimonial links do not point at a missing section on translated pages", () => {
  expect(localizedHref("/#testimonials", "es")).toBe("/es");
  expect(localizedHref("/?source=org#testimonials", "zh")).toBe(
    "/zh?source=org",
  );
  expect(localizedHref("/#testimonials", "en")).toBe("/#testimonials");
  expect(localizedHref("/#check-in", "es")).toBe("/es#check-in");
});
