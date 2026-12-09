import { execFileSync } from "node:child_process";
import {
  batchDigest,
  digest,
  receiptBatch,
  receiptCutoff,
  receiptProject,
  recipientDigest,
  withinRecoveryWindow,
} from "../../lib/projects/late-guest-receipt";

type Guest = { id: string; address: string; signup: string };
export function preview(rows: Guest[]) {
  const seen = new Set<string>();
  if (!rows.length || rows.length > 10)
    throw new Error("Expected one to ten guests");
  const entries = rows.map((row) => {
    if (!row.id || !row.signup || !row.address || seen.has(row.address)) {
      throw new Error("Invalid or duplicate guest");
    }
    seen.add(row.address);
    return recipientDigest(row.id, row.address, row.signup);
  });
  return batchDigest(entries);
}

export async function dispatch(
  expected: string,
  read: () => Promise<Guest[]>,
  send: (
    guest: Guest,
    leaves: string[],
  ) => Promise<{ outcome: string; messageId?: string; transport?: string }>,
  record: (entry: string) => void,
) {
  const queued = await read();
  if (preview(queued) !== expected)
    throw new Error("Recipient preview changed");
  for (const item of queued) {
    const live = await read();
    if (preview(live) !== expected)
      throw new Error("Recipient preview changed during dispatch");
    const guest = live.find((row) => row.id === item.id)!;
    // The protected Actions run is the single-use queue. Record the claim
    // before contacting the provider, including when the process is interrupted.
    const key = digest(guest.id);
    record(`claimed ${key}`);
    const result = await send(
      guest,
      live.map((r) => recipientDigest(r.id, r.address, r.signup)),
    );
    if (
      result.outcome !== "accepted" ||
      result.transport !== "resend" ||
      !result.messageId
    ) {
      record(`unsettled ${key} ${result.outcome}`);
      throw new Error("Reconcile the provider outcome before further sends");
    }
    record(`accepted ${key} receipt-sha256=${result.messageId}`);
  }
}

async function json(url: string, init: RequestInit) {
  const result = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(40000),
    redirect: "error",
  });
  if (!result.ok)
    throw new Error(`Operator request failed (HTTP ${result.status})`);
  return result.json();
}

async function main() {
  const localPreview = process.argv[2] === "--preview";
  const batch = process.env.BATCH_DIGEST;
  const { productionRef } =
    await import("../production/app-release-checks.mjs");
  // A project UUID hash scopes this one-off without publishing its unlisted URL.
  const query = () => {
    return `
    select a.id, lower(trim(a.email)) as address,
           (array_agg(s.id order by s.created_at,s.id))[1] as signup
    from public.projects p
    join public.organizations o on o.id=p.organization_id and o.verified
    join public.anonymous_signups a on a.project_id=p.id
    join public.project_signups s on s.project_id=p.id and s.anonymous_id=a.id and s.organization_id=o.id
    where encode(extensions.digest(p.id::text || '/' || o.id::text,'sha256'),'hex')='${receiptProject}'
      and p.status='upcoming' and p.verification_method='signup-only'
      and s.user_id is null and s.status='approved' and s.created_at <= '${receiptCutoff}'::timestamptz
      and a.linked_user_id is null and a.confirmed_at is not null and a.email_opt_out_at is null
      and a.token is not null and nullif(trim(a.email),'') is not null
    group by a.id order by a.id limit 11`;
  };
  if (localPreview) {
    const result = execFileSync(
      "supabase",
      [
        "db",
        "query",
        "--linked",
        "--project-ref",
        productionRef,
        "--output",
        "json",
        query(),
      ],
      { encoding: "utf8" },
    );
    const rows = JSON.parse(result).rows as Guest[];
    console.log(
      JSON.stringify({
        count: rows.length,
        batch: preview(rows),
        cutoff: receiptCutoff,
      }),
    );
    return;
  }
  if (
    !batch ||
    batch !== receiptBatch ||
    !withinRecoveryWindow(Date.now()) ||
    process.env.GITHUB_REPOSITORY !== "riddhimanrana/lets-assist" ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    process.env.GITHUB_RUN_ATTEMPT !== "1" ||
    !process.env.SUPABASE_ACCESS_TOKEN ||
    !process.env.CRON_SECRET
  ) {
    throw new Error(
      "Protected first-attempt Production workflow and unexpired preview required",
    );
  }
  const read = async (): Promise<Guest[]> =>
    json(
      `https://api.supabase.com/v1/projects/${productionRef}/database/query/read-only`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query: query(), read_only: true }),
      },
    );
  if (preview(await read()) !== batch)
    throw new Error("Recipient preview mismatch");
  await dispatch(
    batch,
    read,
    async (guest, leaves) => {
      const result = await json(
        "https://lets-assist.com/api/operations/late-guest-receipt",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.CRON_SECRET}`,
            ...(process.env.VERCEL_AUTOMATION_BYPASS_SECRET
              ? {
                  "x-vercel-protection-bypass":
                    process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
                }
              : {}),
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ signup: guest.signup, leaves }),
        },
      );
      if (
        typeof result.receipt !== "string" ||
        !/^[a-f0-9]{64}$/.test(result.receipt)
      )
        throw new Error("Reconcile the unconfirmed provider result");
      return {
        outcome: "accepted",
        transport: "resend",
        messageId: result.receipt,
      };
    },
    (message) => console.log(message),
  );
}

if (import.meta.main)
  await main().catch((error) => {
    // Provider response bodies can contain addresses and profile links.
    console.error(
      error instanceof Error &&
        /^(Invalid|Unexpected|Protected|Recipient|Production|Operator|Reconcile|Expected)/.test(
          error.message,
        )
        ? error.message
        : "Guest receipt recovery stopped",
    );
    process.exitCode = 1;
  });
