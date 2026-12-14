// Match the actual change in enforce_admin_content_action. No target is
// physically deleted and removing verification does not suspend an organization.
export function contentEffect(kind?: string | null) {
  switch (kind) {
    case "project":
      return {
        label: "Unlist and pause signups",
        past: "restricted from public listings and new signups",
        reason:
          "The public listing and new signups are paused after moderation review. Existing signups remain valid.",
      };
    case "profile":
      return {
        label: "Make profile private",
        past: "made private",
        reason: "Profile made private after moderation review",
      };
    case "organization":
      return {
        label: "Remove verification",
        past: "unverified",
        reason: "Verification removed after moderation review",
      };
    default:
      return null;
  }
}
