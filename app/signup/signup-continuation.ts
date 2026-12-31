import { authCopy } from "@/lib/i18n/auth";
import type { Locale } from "@/lib/i18n/locale";

/**
 * What the signup page promises the person will get back to.
 *
 * The subtitle said "Sign up to continue with your project signup" for *any*
 * redirect, so a student arriving from a CSF class invitation was told they
 * were in the middle of signing up for a project they had never seen. The
 * copy has to follow the destination or say nothing specific at all.
 *
 * Deliberately shape-based rather than a list of known features: the platform
 * signup page should not have to learn about every plugin that can send
 * someone here.
 */
export function signupContinuationDescription(
  redirectPath?: string | null,
  locale: Locale = "en",
): string {
  const copy = authCopy[locale];
  const path = (redirectPath ?? "").trim();
  if (!path) return copy.signupIntro;
  if (path.startsWith("/organization/join/invite?")) return copy.signupInvite;
  if (path.startsWith("/organization/join?")) return copy.signupJoin;
  const pathname = path.split(/[?#]/u, 1)[0];
  const project = /^\/projects\/([^/]+)\/?$/u.exec(pathname)?.[1];
  if (project === "create") return copy.signupCreateProject;
  if (project && project !== "drafts") return copy.signupProject;
  return copy.signupContinue;
}
