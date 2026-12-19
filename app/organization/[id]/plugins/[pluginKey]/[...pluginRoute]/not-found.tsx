import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

export default function OrganizationPluginRouteNotFound() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <FileQuestion />
          </EmptyMedia>
          <EmptyTitle role="heading" aria-level={1}>
            Page not found
          </EmptyTitle>
          <EmptyDescription>
            This page is unavailable or your account does not have access.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link
            href="/organization"
            className={buttonVariants({ variant: "outline" })}
          >
            Back to organizations
          </Link>
        </EmptyContent>
      </Empty>
    </div>
  );
}
