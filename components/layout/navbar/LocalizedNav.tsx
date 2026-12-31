"use client";

import { navigation } from "@/lib/i18n/navigation";
import { useLocale } from "@/lib/i18n/use-locale";

type Landmark = keyof (typeof navigation)["en"]["landmarks"];

export function LocalizedNav({
  "aria-label": landmark,
  ...props
}: React.ComponentProps<"nav"> & { "aria-label": Landmark }) {
  const { landmarks } = navigation[useLocale()];
  return <nav aria-label={landmarks[landmark]} {...props} />;
}
