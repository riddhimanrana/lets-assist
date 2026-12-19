import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { PageHeader } from "@/components/layout/PageHeader";
import { CertificatesList } from "./CertificatesList";
import type { Certificate } from "./_components/certificate-hours";

type Row = Omit<Certificate, "projects"> & { project_timezone: string | null };
export const metadata: Metadata = {
  title: "Certificates",
  description: "Find, print and export your volunteer service records.",
};

export default async function CertificatesPage() {
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (requiresMfa) redirect("/auth/mfa?redirect=/certificates");
  if (error || !user) redirect("/login?redirect=/certificates");
  const db = await createClient();
  const rows = await readKeysetRows<Row>((after) => {
    const query = db
      .from("user_certificate_read_model")
      .select(
        "id,project_title,creator_name,is_certified,type,event_start,event_end,event_timezone,credited_minutes,volunteer_email,organization_name,issued_at,volunteer_name,project_location,project_timezone,check_in_method",
        after ? {} : { count: "exact" },
      )
      .eq("user_id", user.id)
      .order("id")
      .limit(500);
    return (after ? query.gt("id", after) : query).returns<Row[]>();
  });
  const name = user.user_metadata?.full_name;
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      {rows ? (
        <CertificatesList
          key={user.id}
          certificates={rows.map(({ project_timezone, ...row }) => ({
            ...row,
            projects: { project_timezone },
          }))}
          user={{
            name:
              typeof name === "string" && name.trim()
                ? name.trim()
                : user.email?.split("@")[0] || "Volunteer",
            email: user.email || "",
          }}
        />
      ) : (
        <div className="grid gap-6">
          <PageHeader title="Certificates" />
          <ReadLoadError
            title="We couldn't load all your certificates"
            description="Try again to see complete hours and export your records."
          />
        </div>
      )}
    </div>
  );
}
