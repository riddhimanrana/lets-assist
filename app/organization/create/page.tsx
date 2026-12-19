import { redirect } from "next/navigation";
import { readTrustedAccess } from "@/lib/organization/trusted-access";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { Metadata } from "next";
import { PageHeader } from "@/components/layout/PageHeader";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import OrganizationCreator from "./OrganizationCreator";

export const metadata: Metadata = {
  title: "Create Organization",
  description: "Set up a new organization on Let's Assist",
};

const createBreadcrumb = (
  <Breadcrumb>
    <BreadcrumbList>
      <BreadcrumbItem>
        <BreadcrumbLink render={<Link href="/organization" />}>
          Organizations
        </BreadcrumbLink>
      </BreadcrumbItem>
      <BreadcrumbSeparator />
      <BreadcrumbItem>
        <BreadcrumbPage>Create</BreadcrumbPage>
      </BreadcrumbItem>
    </BreadcrumbList>
  </Breadcrumb>
);

export default async function CreateOrganizationPage() {
  const supabase = await createClient();

  // Use getUser instead of getSession for security
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login?redirect=/organization/create");
  }

  const access = await readTrustedAccess(supabase, user.id);
  if (access.state === "unavailable")
    return (
      <ReadLoadError title="We couldn't check your Trusted Member access" />
    );
  if (access.state !== "approved") {
    const pending = access.state === "pending";
    const declined = access.state === "declined";
    return (
      <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-8 sm:px-6">
        <PageHeader
          breadcrumb={createBreadcrumb}
          title="Create organization"
          description="Only Trusted Members can create organizations."
        />
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ShieldCheck aria-hidden />
            </EmptyMedia>
            <EmptyTitle>
              {pending
                ? "Your application is under review"
                : declined
                  ? "Your application wasn’t approved"
                  : "Trusted Member access required"}
            </EmptyTitle>
            <EmptyDescription>
              {pending
                ? "You don’t need to apply again. You can create a group once an administrator approves your application."
                : declined
                  ? "Open your application for support options."
                  : "Tell us what you’d like to organize. Once approved, you can create a group and invite volunteers."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link className={buttonVariants()} href="/trusted-member">
              {access.state === "new" ? "Apply for access" : "View application"}
            </Link>
            <Link
              className={buttonVariants({ variant: "outline" })}
              href="/projects/create"
            >
              Start an unlisted project
            </Link>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-4 py-8 sm:px-6">
      <PageHeader
        breadcrumb={createBreadcrumb}
        title="Create organization"
        description="Set up the public profile for your organization. You can invite members once it exists."
      />

      <OrganizationCreator userId={user.id} />
    </div>
  );
}
