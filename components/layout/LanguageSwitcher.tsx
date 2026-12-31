"use client";

import { EarthIcon, useAnimatedIcon } from "@/components/icons/animated";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { saveDiscoveryFilters } from "@/lib/i18n/discovery-switch";
import {
  isAuthPage,
  locales,
  localeTag,
  localizedHref,
  localizedPages,
  stripLocale,
  type Locale,
} from "@/lib/i18n/locale";
import { languageNames, navigation } from "@/lib/i18n/navigation";
import { useLocale } from "@/lib/i18n/use-locale";

function supportsLanguageChange(pathname: string) {
  const path = stripLocale(pathname);
  return isAuthPage(pathname) || localizedPages.some((page) => page === path);
}

export function LanguageSwitcher({ pathname }: { pathname: string }) {
  const locale = useLocale();
  const icon = useAnimatedIcon();
  if (!supportsLanguageChange(pathname)) return null;

  const label = navigation[locale].language;
  function changeLanguage(next: Locale) {
    if (next === locale) return;
    // Read filters and sign-in continuations only after a choice, never in a rendered link.
    const { pathname, search, hash } = window.location;
    if (!supportsLanguageChange(pathname)) return;
    if (stripLocale(pathname) === "/projects") saveDiscoveryFilters(next);
    window.location.assign(localizedHref(pathname + search + hash, next));
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            aria-label={`${label} (${languageNames[locale]})`}
            className="size-11 touch-manipulation gap-1.5 px-0 min-[24rem]:w-24 lg:size-9 xl:w-24"
            {...icon.triggerProps}
          >
            <EarthIcon ref={icon.ref} size={16} aria-hidden="true" />
            <span className="hidden min-[24rem]:inline lg:hidden xl:inline">
              {languageNames[locale]}
            </span>
          </Button>
        }
      />
      <DropdownMenuContent
        align="end"
        className="w-36 motion-reduce:animate-none"
      >
        <DropdownMenuRadioGroup
          aria-label={label}
          value={locale}
          onValueChange={changeLanguage}
        >
          {locales.map((value) => (
            <DropdownMenuRadioItem
              key={value}
              closeOnClick
              value={value}
              lang={localeTag(value)}
              className="min-h-11 touch-manipulation lg:min-h-9"
            >
              {languageNames[value]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
