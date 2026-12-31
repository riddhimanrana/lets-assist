import type { ReactNode } from "react";
import { locales } from "@/lib/i18n/locale";

export const dynamicParams = false;
export function generateStaticParams() {
  return locales
    .filter((locale) => locale !== "en")
    .map((locale) => ({ locale }));
}

export default function LanguageLayout({ children }: { children: ReactNode }) {
  return children;
}
