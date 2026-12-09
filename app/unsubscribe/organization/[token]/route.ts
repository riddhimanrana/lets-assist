import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";

type Context = { params: Promise<{ token: string }> };

function page(content: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Organization event emails</title><main><h1>Organization event emails</h1>${content}</main></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex",
        "Content-Security-Policy":
          "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      },
    },
  );
}

export async function GET() {
  return page(
    '<p>Stop receiving event announcements from this organization?</p><form method="post"><input type="hidden" name="List-Unsubscribe" value="One-Click"><button type="submit">Unsubscribe</button></form>',
  );
}

export async function POST(request: Request, { params }: Context) {
  const { token } = await params;
  if (!z.uuid().safeParse(token).success)
    return page("<p>This unsubscribe link is invalid.</p>", 404);
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (
    contentType !== "application/x-www-form-urlencoded" &&
    contentType !== "multipart/form-data"
  )
    return page("<p>Use the unsubscribe button to confirm.</p>", 400);
  const form = await request.formData().catch(() => null);
  if (form?.get("List-Unsubscribe") !== "One-Click")
    return page("<p>Use the unsubscribe button to confirm.</p>", 400);
  const { data, error } = await getAdminClient().rpc(
    "unsubscribe_organization_outreach",
    { p_token: token },
  );
  if (error)
    return page(
      "<p>We could not save your preference. Please try again.</p>",
      503,
    );
  if (data !== true)
    return page("<p>This unsubscribe link is invalid.</p>", 404);
  return page(
    "<p>You are unsubscribed from this organization’s event announcements.</p>",
  );
}
