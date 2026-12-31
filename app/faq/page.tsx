import { FaqContent, faqMetadata } from "./FaqContent";

export const metadata = faqMetadata("en");

export default function FAQPage() {
  return <FaqContent locale="en" />;
}
