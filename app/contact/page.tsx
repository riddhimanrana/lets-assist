import { publicMetadata } from "@/lib/i18n/public-metadata";
import { Metadata } from "next";
import ContactClient from "./ContactClient";

export const metadata: Metadata = publicMetadata(
  "/contact",
  "Contact Us",
  "Get in touch with the Let's Assist team for support, feature requests, bug reports, or organization setup.",
);

export default function ContactPage() {
  return <ContactClient />;
}
