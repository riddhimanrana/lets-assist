import type { ReactNode } from "react";
import { publicMetadata } from "@/lib/i18n/public-metadata";

export const metadata = publicMetadata(
  "/help",
  "Volunteer and organizer help",
  "Learn how to join an organization, create a volunteer project, track hours, manage attendance and download service certificates.",
);

export default function HelpLayout({ children }: { children: ReactNode }) {
  return children;
}
