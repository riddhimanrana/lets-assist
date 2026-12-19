import type { Metadata } from "next";
import { normalizeAnonymousSignupToken } from "@/lib/anonymous-signup-access";
import { ConfirmationForm } from "./ConfirmationForm";
import { ErrorMessage } from "./ErrorMessage";
import { SuccessMessage } from "./SuccessMessage";
import { confirmGuestReview, readGuestReview } from "./review";

export const metadata: Metadata = {
  title: "Confirm your signup",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}

export default async function ConfirmationPage({
  params,
  searchParams,
}: PageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const token = normalizeAnonymousSignupToken(query.token) ?? "";
  const review = await readGuestReview(id, token);
  if (review.state === "error")
    return <ErrorMessage message={review.message} />;
  const success = (
    <SuccessMessage anonymousSignupId={id} anonymousAccessToken={token} />
  );
  if (review.state === "confirmed") return success;

  const pending = review;
  async function confirm() {
    "use server";
    return confirmGuestReview(id, token, pending);
  }

  return (
    <ConfirmationForm
      title={review.title}
      shifts={review.slots.map((slot) => slot.label)}
      action={confirm}
    >
      {success}
    </ConfirmationForm>
  );
}
