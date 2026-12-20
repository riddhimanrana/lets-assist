const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
export function amount(cents: number) {
  return usd.format(cents / 100);
}
const periodName = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});
export function monthName(period: string) {
  return periodName.format(new Date(period + "T00:00:00Z"));
}
