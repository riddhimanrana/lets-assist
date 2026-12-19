import { z } from "zod";

export const applicationLimits = { name: 50, email: 100, reason: 500 } as const;
export const applicationSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter your full name.")
    .max(applicationLimits.name, "Use 50 characters or fewer."),
  email: z
    .string()
    .trim()
    .pipe(
      z
        .email({ error: "Enter a valid contact email." })
        .max(applicationLimits.email, "Use 100 characters or fewer."),
    ),
  reason: z
    .string()
    .trim()
    .min(10, "Describe your volunteer work in at least 10 characters.")
    .max(applicationLimits.reason, "Use 500 characters or fewer."),
});
export type TrustedApplication = z.infer<typeof applicationSchema>;
