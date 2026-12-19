"use server";

import { z } from "zod";
import * as receipts from "./receipts";
import { getAuthUser } from "@/lib/supabase/auth-helpers";
import { getAdminClient } from "@/lib/supabase/admin";
import { hasActiveOrganizationAdminMembership } from "@/lib/organization/active-membership";
import { readOutreachCsv } from "@/lib/organization/outreach/import";
import {
  outreachAudiences,
  type OutreachCampaign,
  type OutreachProject,
  type OutreachDraft,
  type OutreachImportPreview,
  type OutreachResult,
} from "@/lib/organization/outreach/types";

class InputError extends Error {}
const messages: Record<string, string> = {
  outreach_admin_required:
    "Only active organization admins can manage outreach.",
  draft_not_found: "Choose one of your drafts for this organization.",
  project_unavailable:
    "Choose a published organization event that is still open for signups.",
  import_expired: "Preview the CSV again before importing.",
  draft_expired: "Review a new announcement draft before confirming.",
  draft_request_changed: "Review the edited announcement as a new draft.",
  audience_too_large: "Choose an audience with 10,000 recipients or fewer.",
  import_confirmation_required:
    "Preview the CSV and confirm that these contacts consented.",
  invalid_message:
    "Use a single-line subject of up to 160 characters and a message of up to 4,000 characters.",
};

function id(form: FormData, key: string) {
  const result = z.uuid().safeParse(form.get(key));
  if (!result.success)
    throw new InputError("Choose a valid organization, event, or preview.");
  return result.data;
}

function projectAudience(form: FormData) {
  const result = z
    .array(z.enum(outreachAudiences))
    .min(1)
    .max(3)
    .safeParse(form.getAll("audience"));
  if (!result.success)
    throw new InputError("Choose at least one recipient group.");
  return {
    projectId: id(form, "projectId"),
    audience: [...new Set(result.data)],
  };
}

type AdminScope = { p_org: string; p_actor: string };
async function withAdmin<T>(
  form: FormData,
  run: (
    client: ReturnType<typeof getAdminClient>,
    scope: AdminScope,
  ) => Promise<T>,
): Promise<OutreachResult<T>> {
  try {
    const organizationId = id(form, "organizationId");
    const { user, requiresMfa, error } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (!user || requiresMfa || error)
      throw new InputError("Sign in to manage organization outreach.");
    // Bind the open workspace to the original admin. The session remains
    // authoritative for every database call, including a retried confirmation.
    if (form.get("expectedAccountId") !== user.id)
      throw new InputError(
        "Your account changed. Reload this page to manage outreach.",
      );
    const client = getAdminClient();
    if (
      !(await hasActiveOrganizationAdminMembership(
        client,
        organizationId,
        user.id,
      ))
    ) {
      throw new InputError(messages.outreach_admin_required);
    }
    return {
      ok: true,
      data: await run(client, { p_org: organizationId, p_actor: user.id }),
    };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof InputError
          ? error.message
          : "Outreach is temporarily unavailable. Try again.",
    };
  }
}

function value<T>(reply: {
  data: T | null;
  error: { message: string } | null;
}): T {
  if (reply.error || reply.data === null) {
    throw new InputError(
      messages[reply.error?.message ?? ""] ??
        "The outreach request could not be completed. Try again.",
    );
  }
  return reply.data;
}

export async function listOutreachProjects(form: FormData) {
  return withAdmin<{
    projects: OutreachProject[];
    more: boolean;
  }>(form, async (client, scope) => {
    const search = z
      .string()
      .trim()
      .max(160)
      .safeParse(form.get("search") ?? "");
    const page = z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.int().min(0).max(2147483647))
      .safeParse(form.get("page") ?? "0");
    if (!search.success || !page.success)
      throw new InputError("Enter a valid event search and page number.");
    return receipts.projects.parse(
      value(
        await client.rpc("manage_organization_outreach_campaign", {
          ...scope,
          p_action: "projects",
          p_input: {
            search: search.data,
            page: page.data,
            projectId: form.get("projectId")
              ? id(form, "projectId")
              : undefined,
          },
        }),
      ),
    );
  });
}

export async function previewOutreachAudience(form: FormData) {
  return withAdmin<{ recipientCount: number }>(form, async (client, scope) =>
    receipts.eligible.parse(
      value(
        await client.rpc("manage_organization_outreach_campaign", {
          ...scope,
          p_action: "preview",
          p_input: projectAudience(form),
        }),
      ),
    ),
  );
}

export async function draftOutreachAnnouncement(form: FormData) {
  return withAdmin<OutreachDraft>(form, async (client, scope) => {
    const fields = z
      .object({
        subject: z.string().max(160).optional(),
        body: z.string().max(4000).optional(),
      })
      .safeParse({
        subject: form.get("subject") ?? undefined,
        body: form.get("body") ?? undefined,
      });
    if (!fields.success) throw new InputError(messages.invalid_message);
    return receipts.announcement.parse(
      value(
        await client.rpc("manage_organization_outreach_campaign", {
          ...scope,
          p_action: "draft",
          p_input: {
            ...projectAudience(form),
            ...fields.data,
            requestId: id(form, "requestId"),
          },
        }),
      ),
    );
  });
}

export async function confirmOutreachAnnouncement(form: FormData) {
  return withAdmin<{ campaignId: string; queuedCount: number }>(
    form,
    async (client, scope) => {
      const campaignId = id(form, "campaignId");
      const receipt = receipts.queueReceipt.safeParse(
        value(
          await client.rpc("manage_organization_outreach_campaign", {
            ...scope,
            p_action: "confirm",
            p_input: { campaignId },
          }),
        ),
      );
      if (!receipt.success || receipt.data.campaignId !== campaignId)
        throw new InputError(
          "Could not verify the queue receipt. Retry this confirmation or check History.",
        );
      return receipt.data;
    },
  );
}

export async function getOutreachHistory(form: FormData) {
  return withAdmin<{ campaigns: OutreachCampaign[]; workerEnabled: boolean }>(
    form,
    async (client, scope) => ({
      ...receipts.history.parse(
        value(
          await client.rpc("manage_organization_outreach_campaign", {
            ...scope,
            p_action: "history",
            p_input: {},
          }),
        ),
      ),
      workerEnabled:
        process.env.ORGANIZATION_OUTREACH_WORKER_ENABLED === "true",
    }),
  );
}

export async function previewOutreachImport(form: FormData) {
  return withAdmin<OutreachImportPreview>(form, async (client, scope) => {
    const { emails, ...preview } = await readOutreachCsv(form.get("csv")).catch(
      (error: unknown) => {
        throw new InputError(
          error instanceof Error ? error.message : "Choose a valid CSV.",
        );
      },
    );
    const batch = receipts.importPreview.parse(
      value(
        await client.rpc("manage_organization_outreach_import", {
          ...scope,
          p_import: null,
          p_emails: emails,
          p_consent: false,
        }),
      ),
    );
    return { ...preview, importId: batch.importId };
  });
}

export async function confirmOutreachImport(form: FormData) {
  return withAdmin<{ importedCount: number }>(form, async (client, scope) => {
    if (form.get("consent") !== "true")
      throw new InputError(messages.import_confirmation_required);
    return receipts.importReceipt.parse(
      value(
        await client.rpc("manage_organization_outreach_import", {
          ...scope,
          p_import: id(form, "importId"),
          p_emails: null,
          p_consent: true,
        }),
      ),
    );
  });
}

async function myPreference(
  form: FormData,
  write: boolean,
): Promise<OutreachResult<{ subscribed: boolean; canSubscribe: boolean }>> {
  try {
    const organizationId = id(form, "organizationId");
    const { user, requiresMfa, error } = await getAuthUser({
      sensitive: true,
      checkMfa: true,
    });
    if (!user?.email || requiresMfa || error)
      throw new InputError(
        "Sign in with a verified email address to manage event emails.",
      );
    // Only the authenticated principal supplies the RPC actor. A form opened
    // before a sign-in or address change is no longer the choice they saw.
    if (
      (write || form.has("expectedAccountId")) &&
      (form.get("expectedAccountId") !== user.id ||
        form.get("expectedEmail") !== user.email)
    )
      throw new InputError(
        "Your account or email address changed. Reload before trying again.",
      );
    const choice = form.get("subscribed");
    if (write && choice !== "true" && choice !== "false")
      throw new InputError("Choose whether to receive event emails.");
    const response = await getAdminClient().rpc(
      "my_organization_outreach_preference",
      {
        p_org: organizationId,
        p_actor: user.id,
        p_subscribed: write ? choice === "true" : null,
        p_request: write ? id(form, "requestId") : null,
      },
    );
    if (response.error?.message === "verified_account_required")
      throw new InputError(
        "Verify your primary email address to manage event emails.",
      );
    if (response.error?.message === "address_suppressed")
      throw new InputError("Event emails cannot be sent to this address.");
    return { ok: true, data: value(response) };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof InputError
          ? error.message
          : "Email preferences are temporarily unavailable.",
    };
  }
}
export async function getMyOutreachPreference(form: FormData) {
  return myPreference(form, false);
}
export async function setMyOutreachPreference(form: FormData) {
  return myPreference(form, true);
}
