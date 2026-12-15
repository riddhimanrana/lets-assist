import { NextResponse } from "next/server";
import { v5 as uuidV5 } from "uuid";
import { z } from "zod";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { parseSelfReportedHours } from "@/lib/certificates/self-reported-hours";
import { JsonBodyError, readBoundedJson } from "@/lib/security/bounded-json";
import { hoursWriter } from "./auth";

const receiptFields =
  "id, project_title, event_start, event_end, event_timezone, organization_name, type, volunteer_name";

export async function POST(request: Request) {
  try {
    const user = await hoursWriter();
    if (user instanceof Response) return user;

    const key = request.headers.get("Idempotency-Key");
    if (key !== null && !z.uuidv4().safeParse(key).success) {
      return NextResponse.json(
        { error: "Invalid submission key." },
        { status: 400 },
      );
    }
    const parsed = parseSelfReportedHours(
      await readBoundedJson(request, 40 * 1024),
    );
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const body = parsed.data;
    // A random submission key belongs to this account only. The primary key
    // arbitrates concurrent retries without giving a caller a general upsert.
    const id = key
      ? uuidV5(
          `lets-assist/self-reported/${user.id}/${key.toLowerCase()}`,
          uuidV5.URL,
        )
      : null;
    const certificateRow = {
      ...(id ? { id } : {}),
      project_id: null,
      user_id: user.id,
      signup_id: null,
      volunteer_name:
        typeof user.user_metadata?.full_name === "string"
          ? user.user_metadata.full_name
          : null,
      volunteer_email: user.email,
      project_title: body.title,
      project_location: null,
      event_start: parsed.eventStart,
      event_end: parsed.eventEnd,
      event_timezone: body.timeZone,
      organization_name: body.organizationName || null,
      creator_name: body.creatorName,
      is_certified: false,
      creator_id: user.id,
      check_in_method: "self_report",
      schedule_id: null,
      type: "self-reported" as const,
      description: body.description || null,
    } as const;
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("certificates")
      .insert(certificateRow)
      .select(receiptFields)
      .single();

    if (error?.code === "23505" && id) {
      const existing = await supabase
        .from("certificates")
        .select(
          "id, project_title, event_start, event_end, event_timezone, organization_name, type, volunteer_name, creator_name, description",
        )
        .eq("id", id)
        .eq("user_id", user.id)
        .eq("type", "self-reported")
        .eq("is_certified", false)
        .maybeSingle();
      if (existing.error)
        return NextResponse.json(
          {
            error: "Could not confirm your previous submission. Please retry.",
          },
          { status: 503 },
        );
      const row = existing.data;
      if (
        !row ||
        row.project_title !== certificateRow.project_title ||
        row.creator_name !== certificateRow.creator_name ||
        row.organization_name !== certificateRow.organization_name ||
        row.description !== certificateRow.description ||
        row.event_timezone !== certificateRow.event_timezone ||
        Date.parse(row.event_start) !== Date.parse(parsed.eventStart) ||
        Date.parse(row.event_end) !== Date.parse(parsed.eventEnd)
      ) {
        return NextResponse.json(
          {
            code: "submission_conflict",
            error:
              "This submission key was already used. Check All hours before adding another entry.",
          },
          { status: 409 },
        );
      }
      return NextResponse.json({
        success: true,
        certificate: {
          id: row.id,
          project_title: row.project_title,
          event_start: row.event_start,
          event_end: row.event_end,
          event_timezone: row.event_timezone,
          organization_name: row.organization_name,
          type: row.type,
          volunteer_name: row.volunteer_name,
        },
      });
    }
    if (error || !data) {
      safeConsole.error("Error inserting self-reported hours:", error);
      return NextResponse.json(
        { error: "Could not save your hours. Please retry." },
        { status: 500 },
      );
    }
    return NextResponse.json({ success: true, certificate: data });
  } catch (err) {
    if (err instanceof JsonBodyError) {
      const tooLarge = err.code === "too_large";
      return NextResponse.json(
        { error: tooLarge ? "Submission too large." : "Invalid submission." },
        { status: tooLarge ? 413 : 400 },
      );
    }
    safeConsole.error("Unexpected error in self-reported-hours POST:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
