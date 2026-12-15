import { NextResponse } from "next/server";
import { z } from "zod";
import { safeConsole } from "@/lib/safe-console";
import { createClient } from "@/lib/supabase/server";
import { hoursWriter } from "../auth";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await hoursWriter();
    if (user instanceof Response) return user;
    const { id } = await params;
    if (!z.uuid().safeParse(id).success)
      return NextResponse.json(
        { error: "Invalid certificate ID." },
        { status: 400 },
      );

    // Keep all predicates on the write. A missing, foreign or platform
    // certificate gets the same answer without exposing another user's data.
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("certificates")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("type", "self-reported")
      .eq("is_certified", false)
      .select("id")
      .maybeSingle();

    if (error) {
      safeConsole.error("Error deleting certificate:", error);
      return NextResponse.json(
        { error: "Failed to delete certificate" },
        { status: 500 },
      );
    }
    if (!data)
      return NextResponse.json(
        { error: "Certificate not found" },
        { status: 404 },
      );
    return NextResponse.json({
      success: true,
      message: "Self-reported hours deleted successfully",
    });
  } catch (err) {
    safeConsole.error("Unexpected error in self-reported-hours DELETE:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
