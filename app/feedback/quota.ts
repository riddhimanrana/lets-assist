import "server-only";
import { headers } from "next/headers";
import { safeConsole } from "@/lib/safe-console";
import { consumeAiQuota } from "@/lib/ai/rate-limit";
import { getRequestIp } from "@/lib/ai/parse-project-rate-limit-config";

export async function withinFeedbackQuota(
  userId: string,
  feature: "platform-experience" | "general-feedback",
): Promise<boolean> {
  try {
    const requestIp = getRequestIp(await headers());
    const quota = await consumeAiQuota({
      feature,
      windowSeconds: 3600,
      buckets: [
        { scope: "user", identifier: userId, limit: 20 },
        ...(requestIp
          ? [{ scope: "ip", identifier: requestIp, limit: 60 }]
          : []),
      ],
    });
    return quota.allowed;
  } catch (error) {
    safeConsole.error("Feedback rate-limit check failed", error);
    return false;
  }
}
