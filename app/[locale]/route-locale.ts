import { notFound } from "next/navigation";
import { parseLocale } from "@/lib/i18n/locale";

export interface LanguagePageProps {
  params: Promise<{ locale: string }>;
}

export async function routeLocale(params: LanguagePageProps["params"]) {
  const locale = parseLocale((await params).locale);
  if (locale === "en") notFound();
  return locale;
}
