"use client";

import { createContext, useContext, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  isAuthPage,
  localeFromPath,
  localeTag,
  parseLocale,
  type Locale,
} from "./locale";

const LocaleContext = createContext<Locale>("en");

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

type DocumentProps = { children: ReactNode; className: string };

function DocumentFrame({
  locale,
  children,
  className,
}: DocumentProps & { locale: Locale }) {
  return (
    <LocaleContext.Provider value={locale}>
      <html
        lang={localeTag(locale)}
        className={className}
        suppressHydrationWarning
      >
        {children}
      </html>
    </LocaleContext.Provider>
  );
}

// Only the dynamic sign-in and registration routes need the query string.
// Other pages can still be prerendered with the language of their URL.
function AuthDocument(props: DocumentProps) {
  const params = useSearchParams();
  const values = params.getAll("lang");
  return (
    <DocumentFrame
      {...props}
      locale={parseLocale(values.length === 1 ? values[0] : null)}
    />
  );
}

export function LocaleDocument(props: DocumentProps) {
  const pathname = usePathname();
  if (isAuthPage(pathname)) return <AuthDocument {...props} />;
  return <DocumentFrame {...props} locale={localeFromPath(pathname)} />;
}
