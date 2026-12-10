const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export type LegacySignedTag = { name?: unknown; value?: unknown };

/**
 * Read one routing tag from a verified event.
 *
 * WEBHOOK TAGS ARE AN OBJECT, NOT AN ARRAY. Resend's send API accepts
 * `tags: [{name, value}]`, and it is easy to assume the webhook echoes that shape
 * back. It does not: `WebhookEvent.data.tags` is typed `Record<string, string>`,
 * e.g. `{"category": "confirm_email"}`. Reading only the array form meant every
 * routing tag came back null, so every real CSF webhook was silently
 * acknowledged as "some other product" and never reached the ledger.
 *
 * The object shape is therefore canonical and is checked first. The array branch
 * is kept only as a defensive path for a hand-built or proxied payload; it costs
 * nothing and removing it would turn a shape surprise back into silent data loss.
 */
export function readSignedTag(event: unknown, tagName: string): string | null {
  const tags = (event as { data?: { tags?: unknown } })?.data?.tags;
  if (!tags || typeof tags !== "object") return null;

  if (!Array.isArray(tags)) {
    const value = (tags as Record<string, unknown>)[tagName];
    return typeof value === "string" && value.length > 0 ? value : null;
  }

  for (const candidate of tags as LegacySignedTag[]) {
    if (
      candidate &&
      typeof candidate === "object" &&
      candidate.name === tagName &&
      typeof candidate.value === "string" &&
      candidate.value.length > 0
    ) {
      return candidate.value;
    }
  }

  return null;
}

export function readUuidTag(event: unknown, tagName: string): string | null {
  const value = readSignedTag(event, tagName);
  return value !== null && UUID_PATTERN.test(value) ? value : null;
}
