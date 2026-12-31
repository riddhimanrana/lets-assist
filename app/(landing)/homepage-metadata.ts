import { publicMetadata } from "@/lib/i18n/public-metadata";
import { HERO_HEADLINE_TEXT } from "./homepage-headline";

export const homepageMetadata = publicMetadata(
  "/",
  `Let's Assist: ${HERO_HEADLINE_TEXT}`,
  "Find volunteer projects, sign up for shifts and track service hours. Organizers can review attendance, publish hours and issue certificates.",
);
