/** The operator can assign a marginal USD cost per 1,000 outbound messages. */
export function parseSendingRate(value: string | undefined): number | null {
  if (!value || !/^\d{1,7}$/u.test(value)) return null;
  return Number(value);
}

export function estimateSendingCents(
  recipients: number,
  centsPerThousand: number,
) {
  return Math.round((recipients * centsPerThousand) / 1000);
}
