import "server-only";

import { createElement } from "react";
import AnonymousSignupConfirmation from "@/emails/anonymous-signup-confirmation";
import { sendEmail, type SendEmailResult } from "@/services/email";
import type { Project } from "@/types";
import { getScheduleDetails, logSignupDebug, siteUrl } from "./shared";

export async function sendNewGuestSignupEmail({
  project,
  scheduleId,
  signupId,
  anonymousId,
  token,
  email,
  userName,
  selectedSlotCount,
  confirmationRequired,
  traceId,
}: {
  project: Project;
  scheduleId: string;
  signupId: string;
  anonymousId: string;
  token: string;
  email: string;
  userName: string;
  selectedSlotCount: number;
  confirmationRequired: boolean;
  traceId: string;
}): Promise<SendEmailResult["outcome"]> {
  const anonymousProfileUrl = `${siteUrl}/anonymous/${anonymousId}?token=${token}`;
  const { date, timeRange, slotLabel } = getScheduleDetails(
    project,
    scheduleId,
  );
  const confirmationUrl = confirmationRequired
    ? `${siteUrl}/anonymous/${anonymousId}/confirm?token=${token}`
    : anonymousProfileUrl;
  try {
    // Only a newly inserted guest profile gets this receipt. The same
    // profile and its private link are reused on subsequent slots.
    const delivery = await sendEmail({
      to: email,
      subject: confirmationRequired
        ? `Confirm your signup for ${project.title}`
        : "Your Let's Assist guest signup is confirmed",
      react: createElement(AnonymousSignupConfirmation, {
        confirmationUrl,
        projectName: project.title,
        userName: userName,
        anonymousProfileUrl,
        projectDate: date,
        projectTime: timeRange,
        slotLabel,
        selectedSlotCount,
        alreadyConfirmed: !confirmationRequired,
        minimalReceipt: !confirmationRequired,
      }),
      type: "transactional",
      idempotencyKey: `anonymous-signup/${signupId}`,
    });
    logSignupDebug(traceId, "anonymous_email_delivery", {
      outcome: delivery.outcome,
      code: delivery.code,
    });
    return delivery.outcome;
  } catch {
    logSignupDebug(traceId, "anonymous_email_delivery", {
      outcome: "unknown_outcome",
    });
    return "unknown_outcome";
  }
}
