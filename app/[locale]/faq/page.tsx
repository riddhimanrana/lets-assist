import { FaqContent, faqMetadata } from "@/app/faq/FaqContent";
import { routeLocale, type LanguagePageProps } from "../route-locale";

export async function generateMetadata({ params }: LanguagePageProps) {
  return faqMetadata(await routeLocale(params));
}

export default async function LocalizedFAQ({ params }: LanguagePageProps) {
  return <FaqContent locale={await routeLocale(params)} />;
}
