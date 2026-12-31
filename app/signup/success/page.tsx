import type { Metadata } from "next";
import Link from "next/link";
import { Mail } from "lucide-react";
import { z } from "zod";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { authCopy } from "@/lib/i18n/auth";
import { verificationCopy } from "@/lib/i18n/auth-verification";
import { localizedHref, parseLocale } from "@/lib/i18n/locale";
import { publicMetadata } from "@/lib/i18n/public-metadata";
import { ResendVerificationButton } from "./ResendVerificationButton";
import { normalizeRedirectPath } from "../redirect-utils";

type SignupSuccessSearchParams = {
  lang?: string | string[];
  email?: string | string[];
  redirect?: string | string[];
};

type PageProps = {
  searchParams: Promise<SignupSuccessSearchParams>;
};

function verificationPage(params: SignupSuccessSearchParams) {
  const locale = parseLocale(params.lang);
  const copy = verificationCopy[locale];
  const email = z.string().trim().email().max(320).safeParse(params.email);
  return {
    locale,
    copy,
    email: email.data,
    title: email.success ? copy.title : copy.invalidTitle,
    description: email.success ? copy.description : copy.invalidDescription,
  };
}

// The document language depends on this request's query string.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: PageProps): Promise<Metadata> {
  const { locale, title, description } = verificationPage(await searchParams);
  return {
    ...publicMetadata("/signup/success", title, description, locale),
    robots: { index: false, follow: false },
  };
}

export default async function SignupSuccessPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const { locale, copy, email, title, description } = verificationPage(params);
  const auth = authCopy[locale];
  const redirectPath =
    typeof params.redirect === "string"
      ? normalizeRedirectPath(params.redirect)
      : null;
  const continuation = redirectPath
    ? `?redirect=${encodeURIComponent(redirectPath)}`
    : "";

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <Card className="mx-auto w-full max-w-md">
        <CardHeader className="space-y-2 text-center">
          {email && (
            <div className="mx-auto rounded-full bg-primary/10 p-3">
              <Mail className="size-12 text-primary" aria-hidden="true" />
            </div>
          )}
          <CardTitle className="text-2xl">
            <h1>{title}</h1>
          </CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        {email && (
          <CardContent className="space-y-4">
            <p className="text-center text-sm text-muted-foreground">
              {copy.help}
            </p>
            <ResendVerificationButton
              locale={locale}
              email={email}
              redirectPath={redirectPath}
            />
          </CardContent>
        )}
        <CardFooter className="justify-center text-center">
          {email ? (
            <p className="text-sm text-muted-foreground">
              {auth.haveAccount}{" "}
              <Link
                href={localizedHref(`/login${continuation}`, locale)}
                prefetch={false}
                className="font-medium text-primary underline underline-offset-2"
              >
                {auth.login}
              </Link>
            </p>
          ) : (
            <Link
              href={localizedHref(`/signup${continuation}`, locale)}
              prefetch={false}
              className={buttonVariants()}
            >
              {copy.start}
            </Link>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
