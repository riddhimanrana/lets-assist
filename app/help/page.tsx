import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/layout/PageHeader";
import { buttonVariants } from "@/components/ui/button-variants";
import { HelpGuide } from "./HelpGuide";

export const metadata: Metadata = {
  title: "Help center",
  description:
    "Step-by-step help with volunteer signups, shift calendars, organizations, attendance, certificates and hours reports.",
};

export default function HelpPage() {
  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        title="Help center"
        description="Get help with a shift, a service record or your team’s next event."
      />
      <HelpGuide />
      <section className="mt-4 flex flex-col gap-4 border-t pt-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid gap-1">
          <h2 className="font-medium">Still need help?</h2>
          <p className="text-muted-foreground text-sm">
            For a missing shift or time correction, contact your organizer
            first.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/faq" className={buttonVariants({ variant: "outline" })}>
            FAQ
          </Link>
          <Link href="/contact#support" className={buttonVariants()}>
            Contact support
          </Link>
        </div>
      </section>
    </div>
  );
}
