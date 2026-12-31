import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Clock3, MapPin } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { createProjectSignupHref } from "@/lib/i18n/discovery";
import { localizedHref } from "@/lib/i18n/locale";
import { publicMetadata } from "@/lib/i18n/public-metadata";
import { WebsiteData } from "@/lib/i18n/StructuredData";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { landing } from "./landing";
import { routeLocale, type LanguagePageProps } from "./route-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: LanguagePageProps) {
  const locale = await routeLocale(params);
  const { title, description } = landing[locale];
  return publicMetadata("/", title, description, locale);
}

export default async function LocalizedLanding({
  params,
  searchParams,
}: LanguagePageProps & {
  searchParams: Promise<{
    noRedirect?: string;
    error?: string;
    error_description?: string;
  }>;
}) {
  const locale = await routeLocale(params);
  const query = await searchParams;
  const copy = landing[locale];
  if (query.error && query.error_description) {
    return (
      <div className="mx-auto max-w-lg space-y-6 px-6 py-24">
        <h1 className="text-2xl font-semibold">{copy.error}</h1>
        <Link
          href={localizedHref("/login", locale)}
          className={buttonVariants()}
        >
          {copy.login}
        </Link>
      </div>
    );
  }
  const { user } = await getAuthUser();
  if (user && query.noRedirect !== "1") redirect("/home");

  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-12 sm:px-8 lg:py-24">
      <WebsiteData locale={locale} />
      <div
        id="journey"
        className="scroll-mt-24 grid items-center gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-14"
      >
        <div>
          <h1 className="text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl">
            {copy.intro}{" "}
            <span className="block text-primary">{copy.headline}</span>
          </h1>
          <p className="mt-6 max-w-prose text-pretty text-lg leading-relaxed text-muted-foreground">
            {copy.description}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href={localizedHref("/projects", locale)}
              className={buttonVariants({ size: "lg" })}
            >
              {copy.explore}
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link
              href={localizedHref("/faq", locale)}
              className={buttonVariants({ size: "lg", variant: "outline" })}
            >
              {copy.learn}
            </Link>
          </div>
        </div>
        <figure className="overflow-hidden rounded-2xl border bg-card text-card-foreground shadow-sm">
          <div className="relative aspect-[16/9]">
            <Image
              src="/demo/projects/santa-cruz-beach-cleanup.png"
              alt=""
              fill
              preload
              sizes="(min-width: 1024px) 480px, 100vw"
              className="object-cover"
            />
          </div>
          <figcaption className="space-y-2 p-6" data-nosnippet>
            <span className="text-sm font-medium text-muted-foreground">
              {copy.example}
            </span>
            <p className="text-xl font-semibold tracking-tight">{copy.name}</p>
            <p className="flex items-center gap-2 text-sm">
              <MapPin className="size-4 shrink-0" aria-hidden="true" />
              {copy.place}
            </p>
            <p className="flex items-center gap-2 text-sm">
              <Clock3 className="size-4 shrink-0" aria-hidden="true" />
              {copy.time} · {copy.duration}
            </p>
          </figcaption>
        </figure>
      </div>
      <div className="mt-16 grid gap-10 border-t pt-10 sm:grid-cols-2 lg:mt-24 lg:gap-20">
        <section id="check-in" className="scroll-mt-24 space-y-4">
          <h2 className="text-2xl font-semibold tracking-tight">
            {copy.volunteers}
          </h2>
          <p className="leading-7 text-muted-foreground">{copy.checkin}</p>
          <p className="leading-7 text-muted-foreground">{copy.hours}</p>
        </section>
        <section id="org-tooling" className="scroll-mt-24 space-y-4">
          <h2 className="text-2xl font-semibold tracking-tight">
            {copy.organizers}
          </h2>
          <p className="leading-7 text-muted-foreground">{copy.organize}</p>
          <Link
            href={createProjectSignupHref(locale)}
            className={buttonVariants({ variant: "outline" })}
          >
            {copy.create}
            <ArrowRight aria-hidden="true" />
          </Link>
        </section>
      </div>
    </div>
  );
}
