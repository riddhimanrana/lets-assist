import { PageHeader } from "@/components/layout/PageHeader";
import { ReadLoadError } from "@/components/projects/ReadLoadError";

export function OrganizationLoadError() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6 px-4 py-8">
      <PageHeader title="Organization" />
      <ReadLoadError title="We couldn't load this organization" />
    </div>
  );
}
