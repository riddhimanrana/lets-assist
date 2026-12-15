import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/supabase/auth-helpers";

export async function hoursWriter() {
  const { user, error, requiresMfa } = await getAuthUser({
    sensitive: true,
    checkMfa: true,
  });
  if (error)
    return NextResponse.json(
      { error: "Account verification is temporarily unavailable." },
      { status: 503, headers: { "Retry-After": "5" } },
    );
  if (requiresMfa)
    return NextResponse.json(
      { error: "Complete two-factor authentication to edit your hours." },
      { status: 403 },
    );
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return user;
}
