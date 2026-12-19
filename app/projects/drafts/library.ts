import "server-only";

import { format, isValid, parse } from "date-fns";
import type { createClient } from "@/lib/supabase/server";
import { readKeysetRows } from "@/lib/supabase/read-keyset";
import { stripHtml } from "@/lib/utils";

type Client = Awaited<ReturnType<typeof createClient>>;

// Keep the editor lightweight even when there are years of saved drafts.
// Full form state, private plugin data and waiver settings stay out of both lists.
const previewFields =
  "id,title,updated_at,form_title:draft_data->basicInfo->>title,location:draft_data->basicInfo->>location,event_type:draft_data->>eventType,one_time:draft_data->schedule->oneTime->>date,areas_date:draft_data->schedule->sameDayMultiArea->>date,multi_date:draft_data->schedule->multiDay->0->>date";
const libraryFields =
  `${previewFields},description:draft_data->basicInfo->>description,organization_id:draft_data->basicInfo->>organizationId` as const;

type Row = {
  id: string;
  updated_at: string;
  title: string | null;
  form_title: string | null;
  location: string | null;
  event_type: string | null;
  one_time: string | null;
  areas_date: string | null;
  multi_date: string | null;
};
type LibraryRow = Row & {
  description: string | null;
  organization_id: string | null;
};

function preview(row: Row) {
  const multi = row.event_type === "multiDay";
  const day = multi
    ? row.multi_date
    : row.event_type === "sameDayMultiArea"
      ? row.areas_date
      : row.one_time;
  const date = day && parse(day, "yyyy-MM-dd", new Date(0));
  const schedule =
    date && isValid(date)
      ? `${multi ? "Multi-day · " : ""}${format(date, "MMM d, yyyy")}`
      : "No date set";
  return {
    id: row.id,
    updatedAt: row.updated_at,
    title: (
      row.form_title?.trim() ||
      row.title?.trim() ||
      "Untitled draft"
    ).slice(0, 256),
    location: row.location?.trim().slice(0, 400) || "",
    schedule,
  };
}

export type DraftPreview = ReturnType<typeof preview>;
export type RecentDrafts = { items: DraftPreview[]; total: number };
export type DraftSummary = DraftPreview & {
  description: string;
  organization: { id: string; name: string } | null;
};

export async function readRecentDrafts(
  db: Client,
  userId: string,
): Promise<RecentDrafts | null> {
  const { data, error, count } = await db
    .from("project_drafts")
    .select(previewFields, { count: "exact" })
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .order("id")
    .limit(12);
  if (error || !data || count == null) return null;
  return { items: data.map(preview), total: count };
}

function descriptionPreview(value: string | null) {
  if (!value) return "";
  const text = stripHtml(
    value.slice(0, 4096).replace(/<\/(p|div|li|h[1-6])>|<br\s*\/?>/giu, "$& "),
  )
    .replace(/\s+/gu, " ")
    .trim();
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

export async function readDraftLibrary(
  db: Client,
  userId: string,
): Promise<DraftSummary[] | null> {
  const rows = await readKeysetRows<LibraryRow>((after) => {
    const query = db
      .from("project_drafts")
      .select(libraryFields, after ? {} : { count: "exact" })
      .eq("user_id", userId)
      .order("id")
      .limit(250);
    return after ? query.gt("id", after) : query;
  });
  if (!rows) return null;

  // The owner controls the JSON, so only well-formed ids go into a PostgREST
  // filter. The signed-in client's RLS policy still determines visible names.
  const organizations = new Map<string, string>();
  const ids = [
    ...new Set(
      rows.flatMap(({ organization_id: id }) =>
        id && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(id)
          ? [id.toLowerCase()]
          : [],
      ),
    ),
  ];
  for (let offset = 0; offset < ids.length; offset += 75) {
    const { data, error } = await db
      .from("organizations")
      .select("id,name")
      .in("id", ids.slice(offset, offset + 75));
    if (error || !data) return null;
    for (const org of data) organizations.set(org.id, org.name);
  }
  return rows
    .map((row) => {
      const id = row.organization_id?.toLowerCase();
      return {
        ...preview(row),
        description: descriptionPreview(row.description),
        organization:
          id && id !== "personal"
            ? {
                id: organizations.has(id) ? id : "unavailable",
                name: organizations.get(id) || "Organization unavailable",
              }
            : null,
      };
    })
    .sort(
      (a, b) =>
        Date.parse(b.updatedAt) - Date.parse(a.updatedAt) ||
        a.id.localeCompare(b.id),
    );
}
