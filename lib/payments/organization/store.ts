import "server-only";

import { z } from "zod";
import { getAdminClient } from "@/lib/supabase/admin";

const cents = z.int().nonnegative();
const billingEstimate = z.object({
  id: z.guid(),
  name: z.string(),
  revision: z.string(),
  quote: z.object({
    period: z.iso.date(),
    activeMembers: z.int().nonnegative(),
    includedMembers: z.int().nonnegative(),
    unitCents: cents,
    membershipCents: cents,
    pluginCents: cents,
    subtotalCents: cents,
    customRequired: z.boolean(),
    plugins: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        installed: z.boolean(),
        sponsored: z.boolean(),
        cents: cents.nullable(),
      }),
    ),
  }),
  checkout: z
    .object({
      id: z.guid(),
      state: z.enum(["paid", "open"]),
      sessionId: z.string().nullable(),
      origin: z.url(),
      expiresAt: z.int(),
      subtotalCents: cents,
      matchesQuote: z.boolean(),
    })
    .nullable(),
});

export type BillingEstimate = z.infer<typeof billingEstimate>;

const activity = z
  .array(
    billingEstimate.shape.quote
      .pick({
        period: true,
        activeMembers: true,
        membershipCents: true,
        pluginCents: true,
        subtotalCents: true,
      })
      .extend({ state: z.enum(["open", "paid"]) }),
  )
  .max(12);

export async function readTestActivity(actor: string, org: string) {
  const { data, error } = await getAdminClient().rpc(
    "organization_test_checkout_history",
    {
      p_actor: actor,
      p_org: org,
    },
  );
  const result = activity.safeParse(data);
  if (error || !result.success) return null;
  return result.data;
}

export async function readBillingEstimate(
  actor: string,
  identifier: string,
  reservation?: { revision: string; origin: string },
) {
  const { data, error } = await getAdminClient().rpc(
    "organization_billing_estimate",
    {
      p_actor: actor,
      p_identifier: identifier,
      p_reviewed_quote: reservation?.revision ?? null,
      p_return_origin: reservation?.origin ?? null,
    },
  );
  if (error?.code === "42501") return null;
  if (error) throw new Error("Organization estimate unavailable");
  return billingEstimate.parse(data);
}

export type TestSessionRecord = {
  checkoutId: string;
  orgId: string;
  sessionId: string;
  amountCents: number;
  receipt?: { id: string; outcome: "paid" | "expired" };
};

export async function recordTestSession(record: TestSessionRecord) {
  const { error } = await getAdminClient().rpc(
    "record_organization_test_session",
    {
      p_checkout: record.checkoutId,
      p_org: record.orgId,
      p_session: record.sessionId,
      p_cents: record.amountCents,
      p_event: record.receipt?.id ?? null,
      p_outcome: record.receipt?.outcome ?? null,
    },
  );
  if (error) throw new Error("Test checkout receipt unavailable");
}
