import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { localizedHref, localeTag, type Locale } from "@/lib/i18n/locale";
import { publicMetadata } from "@/lib/i18n/public-metadata";
import { StructuredData } from "@/lib/i18n/StructuredData";
import { faqCopy } from "./questions";

export function faqMetadata(locale: Locale) {
  const { title, description } = faqCopy[locale];
  return publicMetadata("/faq", title, description, locale);
}

export function FaqContent({ locale }: { locale: Locale }) {
  const copy = faqCopy[locale];
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <StructuredData
        data={{
          "@type": "FAQPage",
          inLanguage: localeTag(locale),
          mainEntity: copy.questions.map(([name, text]) => ({
            "@type": "Question",
            name,
            acceptedAnswer: { "@type": "Answer", text },
          })),
        }}
      />
      <PageHeader title={copy.title} description={copy.description} />
      <Accordion className="mt-6 w-full" defaultValue={["item-1"]}>
        {copy.questions.map(([question, answer], index) => (
          <AccordionItem key={question} value={`item-${index + 1}`}>
            <AccordionTrigger headingLevel={2} className="py-4 text-base">
              {question}
            </AccordionTrigger>
            <AccordionContent
              keepMounted
              className="text-muted-foreground max-w-prose text-sm leading-6"
            >
              <p>{answer}</p>
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
      <section className="mt-12 flex flex-col gap-4 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-medium">{copy.more}</h2>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/contact"
            hrefLang="en"
            className={buttonVariants({ variant: "outline" })}
          >
            {copy.contact}
          </Link>
          <Link
            href={localizedHref("/projects", locale)}
            className={buttonVariants()}
          >
            {copy.explore}
          </Link>
        </div>
      </section>
    </div>
  );
}
