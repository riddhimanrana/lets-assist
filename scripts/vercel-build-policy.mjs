const DEVELOPMENT_RELEASE_MARKER = "[deploy-development]";
const INTEGRATION_MERGE_PATTERN =
  /^Merge pull request #[1-9][0-9]* from [A-Za-z0-9_.-]+\/codex\/csf-integration-[A-Za-z0-9._/-]+$/u;

function normalizeOptional(value) {
  const normalized = value?.trim();
  return normalized ? normalized : undefined;
}

/** @param {{ branch?: string, commitMessage?: string, environment?: string, commitSha?: string, explicitReleaseSha?: string, explicitDevelopmentSha?: string, explicitMembershipSha?: string }} input */
export function shouldRunVercelBuild({
  branch,
  commitMessage,
  environment = undefined,
  commitSha = undefined,
  explicitReleaseSha = undefined,
  explicitDevelopmentSha = undefined,
  explicitMembershipSha = undefined,
}) {
  // Only the staged release request supplies this per-deployment override.
  if (
    environment === "production" &&
    /^[0-9a-f]{40}$/u.test(explicitReleaseSha ?? "") &&
    explicitReleaseSha === commitSha
  )
    return true;
  const normalizedBranch = normalizeOptional(branch);
  // The protected, scope-checked display-hotfix workflow creates an immutable
  // Preview from Main without assigning either shared domain.
  if (
    environment === "preview" &&
    normalizedBranch === "main" &&
    /^[0-9a-f]{40}$/u.test(explicitMembershipSha ?? "") &&
    explicitMembershipSha === commitSha
  )
    return true;
  // An operator can request this exact Preview revision without changing shared settings.
  if (
    environment === "preview" &&
    normalizedBranch === "development" &&
    /^[0-9a-f]{40}$/u.test(explicitDevelopmentSha ?? "") &&
    explicitDevelopmentSha === commitSha
  )
    return true;

  // A non-Git deployment is an explicit operator action. Do not block it.
  if (!normalizedBranch) return true;
  if (normalizedBranch !== "development") return false;

  return isDevelopmentReleaseCommitMessage(commitMessage);
}

export function isDevelopmentReleaseCommitMessage(commitMessage) {
  const normalizedMessage = normalizeOptional(commitMessage) ?? "";
  const [firstLine, separator, title] = normalizedMessage.split(/\r?\n/u, 3);

  if (firstLine.includes(DEVELOPMENT_RELEASE_MARKER)) return true;
  // GitHub's default merge message places the PR title after a blank line.
  if (
    /^Merge pull request #[1-9][0-9]* from [^\s/]+\/\S+$/u.test(firstLine) &&
    separator === "" &&
    title?.startsWith(DEVELOPMENT_RELEASE_MARKER + " ")
  )
    return true;

  return INTEGRATION_MERGE_PATTERN.test(firstLine);
}

if (import.meta.main) {
  const shouldBuild = shouldRunVercelBuild({
    branch: process.env.VERCEL_GIT_COMMIT_REF,
    commitMessage: process.env.VERCEL_GIT_COMMIT_MESSAGE,
    environment: process.env.VERCEL_ENV,
    commitSha: process.env.VERCEL_GIT_COMMIT_SHA,
    explicitReleaseSha: process.env.LETS_ASSIST_EXPLICIT_RELEASE_SHA,
    explicitDevelopmentSha: process.env.LETS_ASSIST_EXPLICIT_DEVELOPMENT_SHA,
    explicitMembershipSha: process.env.LETS_ASSIST_EXPLICIT_MEMBERSHIP_SHA,
  });

  if (shouldBuild) {
    console.log("Vercel build policy: continue.");
    process.exit(1);
  }

  console.log("Vercel build policy: skip this Git revision.");
  process.exit(0);
}
