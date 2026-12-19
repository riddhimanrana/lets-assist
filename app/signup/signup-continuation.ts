import { memberReviewPath, staffReviewPath } from "@/lib/auth/account-entry";

function continuation(redirectPath?: string | null) {
  const path = redirectPath?.trim().split(/[?#]/, 1)[0].replace(/\/+$/, "");
  if (!path) return null;
  if (path === "/projects/create") return "create a volunteer project";
  if (path === "/projects/drafts") return "return to your project drafts";
  if (path === "/organization/create") return "set up your organization";
  if (path === staffReviewPath) return "review your staff invitation";
  if (path === memberReviewPath) return "review your organization invitation";
  if (path === "/organization/join")
    return "review the organization before you join";
  if (/^\/projects\/[^/]+$/.test(path))
    return "continue with your project signup";
  return "continue where you left off";
}

export function signupContinuationDescription(redirectPath?: string | null) {
  const goal = continuation(redirectPath);
  return goal
    ? `Sign up to ${goal}`
    : "Enter your details below to create your account";
}

export function loginContinuationDescription(redirectPath?: string | null) {
  const goal = continuation(redirectPath);
  return goal
    ? `Sign in to ${goal}`
    : "Enter your email and password to sign in.";
}
