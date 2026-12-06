import "server-only";
import { z } from "zod";
import { getGoogleOAuthConnectionForBinding } from "@/lib/auth/google-oauth-connection-store";
import { organizationCalendarGoogleBinding } from "@/services/calendar";
import { getAdminClient } from "@/lib/supabase/admin";
import { googleCalendarEventUrl } from "@/lib/google-calendar-identifiers";
import { verifyOwnedLegacyCalendar } from "@/services/personal-calendar/destination";

const destinationSchema = z.object({
  state: z
    .enum(["provisioning", "ready", "unknown_outcome", "rejected"])
    .nullable(),
  calendar_id: z.string().nullable(),
  owner_user_id: z.string().nullish(),
  connection_id: z.string().nullish(),
  operation_id: z.string().uuid().nullable(),
  legacy_id: z.string().nullable(),
  should_create: z.boolean(),
});

type CalendarRequest = {
  userId: string;
  organizationId: string;
  accessToken: string;
  calendarName: string;
};

// A secondary calendar can expose its data owner even when the token cannot
// read Calendar List. Use this proof only for the canonical destination held
// by the same actor and the same active organization-purpose connection.
async function confirmsRecordedOwner(
  current: z.infer<typeof destinationSchema>,
  options: CalendarRequest,
  fetchImpl: typeof fetch,
) {
  const id = current.calendar_id;
  if (
    current.state !== "ready" ||
    !id ||
    !/^[a-z0-9]+@group\.calendar\.google\.com$/iu.test(id) ||
    current.legacy_id !== id ||
    current.owner_user_id !== options.userId ||
    !current.connection_id
  )
    return false;
  const bound = await getGoogleOAuthConnectionForBinding(
    options.userId,
    organizationCalendarGoogleBinding(options.organizationId),
    { useServiceRole: true },
  );
  if (bound?.id !== current.connection_id || !bound.calendar_email)
    return false;
  const request = {
    headers: { Authorization: `Bearer ${options.accessToken}` },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  } as const;
  const metadata = await fetchImpl(
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}?fields=kind,id,dataOwner`,
    request,
  );
  if (!metadata.ok) return false;
  const calendar = await metadata.json();
  if (
    calendar?.kind !== "calendar#calendar" ||
    calendar.id !== id ||
    calendar.dataOwner !== bound.calendar_email
  )
    return false;
  const identity = await fetchImpl(
    "https://www.googleapis.com/oauth2/v2/userinfo",
    request,
  );
  if (!identity.ok) return false;
  const account = await identity.json();
  return (
    account?.verified_email === true && account.email === bound.calendar_email
  );
}

export async function ensureDurableOrganizationCalendar(
  options: CalendarRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<{ calendarId: string; created: boolean } | null> {
  const admin = getAdminClient();
  const actor = {
    p_actor: options.userId,
    p_organization: options.organizationId,
  };
  const claim = async (extra: Record<string, unknown> = {}) => {
    const { data, error } = await admin.rpc(
      "claim_organization_calendar_destination",
      {
        ...actor,
        ...extra,
      },
    );
    const parsed = destinationSchema.safeParse(data);
    return error || !parsed.success ? null : parsed.data;
  };
  try {
    const current = await claim();
    if (
      !current ||
      (current.state !== null &&
        current.state !== "ready" &&
        current.state !== "rejected")
    )
      return null;
    const existingId = current.calendar_id ?? current.legacy_id;
    if (existingId) {
      if (await confirmsRecordedOwner(current, options, fetchImpl)) {
        // Revalidate the held destination after the provider round trip. This
        // proof permits reuse only: it cannot adopt or rebind a destination.
        const latest = await claim();
        return latest?.state === "ready" &&
          latest.calendar_id === existingId &&
          latest.legacy_id === existingId &&
          latest.owner_user_id === options.userId &&
          latest.connection_id === current.connection_id
          ? { calendarId: existingId, created: false }
          : null;
      }
      const proof = await verifyOwnedLegacyCalendar(
        options.accessToken,
        existingId,
        fetchImpl,
      );
      if (proof === "unconfirmed") return null;
      if (proof === "owned") {
        // This compare-and-swap also binds a verified replacement admin to the
        // existing destination. A browser preference cannot select a calendar.
        const adopted = await claim({ p_verified_calendar_id: existingId });
        return adopted?.state === "ready" && adopted.calendar_id === existingId
          ? { calendarId: existingId, created: false }
          : null;
      }
    }
    const reserved = await claim({
      p_allow_create: true,
      p_replace_calendar_id: existingId,
    });
    if (
      !reserved?.should_create ||
      reserved.state !== "provisioning" ||
      !reserved.operation_id
    )
      return null;
    let outcome = "unknown_outcome";
    let createdId: string | null = null;
    try {
      const response = await fetchImpl(
        "https://www.googleapis.com/calendar/v3/calendars",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${options.accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            summary: options.calendarName,
            description: `Volunteer events from ${options.calendarName} on Let's Assist`,
            timeZone: "America/Los_Angeles",
          }),
          redirect: "error",
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (response.ok) {
        const data: unknown = await response.json();
        const parsed = z.object({ id: z.string() }).safeParse(data);
        if (parsed.success && parsed.data.id !== "primary") {
          googleCalendarEventUrl(parsed.data.id);
          createdId = parsed.data.id;
          outcome = "ready";
        }
      } else if ([400, 401, 403, 404, 422].includes(response.status)) {
        outcome = "rejected";
      }
    } catch {
      // A lost creation response is not permission to create another calendar.
    }
    const { data, error } = await admin.rpc(
      "complete_organization_calendar_destination",
      {
        ...actor,
        p_operation: reserved.operation_id,
        p_outcome: outcome,
        p_calendar_id: createdId,
      },
    );
    if (
      error ||
      !createdId ||
      !data ||
      data.state !== "ready" ||
      data.calendar_id !== createdId
    )
      return null;
    return { calendarId: createdId, created: true };
  } catch {
    return null;
  }
}
