"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { passwordSchema } from "@/lib/auth/password-policy";
import { useHydrated } from "@/hooks/useHydrated";
import { updatePassword } from "./actions";
import { passwordRecoveryPath } from "../continuation";
import { RecoveryCard } from "../RecoveryCard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldError,
} from "@/components/ui/field";

const resetPasswordSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });
type ResetPasswordValues = z.infer<typeof resetPasswordSchema>;
type ResetPasswordFormProps = { token: string; redirectPath?: string | null };

export default function ResetPasswordForm({
  token,
  redirectPath,
}: ResetPasswordFormProps) {
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [restart, setRestart] = useState(false);
  const busy = useRef(false);
  const hydrated = useHydrated();
  const router = useRouter();
  const login = passwordRecoveryPath("/login", redirectPath);
  const again = passwordRecoveryPath("/reset-password", redirectPath);
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { password: "", confirmPassword: "" },
  });

  async function onSubmit(data: ResetPasswordValues) {
    if (busy.current || restart) return;
    busy.current = true;
    setLoading(true);
    setProblem(undefined);
    try {
      const formData = new FormData();
      formData.set("password", data.password);
      formData.set("token", token);
      const result = await updatePassword(formData);
      if (result.error) {
        if (result.error.password)
          form.setError(
            "password",
            { type: "server", message: result.error.password[0] },
            { shouldFocus: true },
          );
        if (result.error.server) setProblem(result.error.server[0]);
        if (result.restart) {
          form.reset();
          setRestart(true);
        }
        return;
      }
      form.reset();
      setRestart(true);
      if (result.signOutWarning) {
        setProblem(
          "Your password changed, but we couldn’t confirm sign-out on other devices. Sign in and review Account security.",
        );
        return;
      }
      toast.success("Password updated. Sign in with your new password.");
      router.replace(login);
    } catch {
      form.reset();
      setRestart(true);
      setProblem(
        "We couldn’t confirm the change. Try signing in with the new password first. If it doesn’t work, request a new link.",
      );
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  return (
    <RecoveryCard
      title={restart ? "Next steps" : "Set new password"}
      description={
        restart
          ? "Use your account email to continue."
          : "Choose a password you haven’t used for this account."
      }
    >
      {problem && (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
      {restart ? (
        <div className="grid gap-2">
          <Link href={login} replace className={buttonVariants()}>
            Sign in
          </Link>
          <Link
            href={again}
            replace
            className={buttonVariants({ variant: "outline" })}
          >
            Request a new link
          </Link>
          <Link
            href="/contact#support"
            className={buttonVariants({ variant: "link" })}
          >
            Get help signing in
          </Link>
        </div>
      ) : (
        <form
          method="post"
          noValidate
          onSubmit={form.handleSubmit(onSubmit)}
          data-hydrated={hydrated}
          aria-busy={loading}
          className="grid min-w-0 grid-cols-1 gap-5"
        >
          {(["password", "confirmPassword"] as const).map((name) => (
            <Controller
              key={name}
              control={form.control}
              name={name}
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={name}>
                    {name === "password"
                      ? "New password"
                      : "Confirm new password"}
                  </FieldLabel>
                  <Input
                    id={name}
                    type="password"
                    autoComplete="new-password"
                    {...field}
                    disabled={!hydrated}
                    readOnly={loading}
                    required
                    aria-invalid={fieldState.invalid}
                    aria-describedby={
                      [
                        name === "password" ? "password-hint" : null,
                        fieldState.invalid ? name + "-error" : null,
                      ]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    className="h-11 rounded-xl px-4"
                  />
                  {fieldState.invalid && (
                    <FieldError
                      id={name + "-error"}
                      errors={[fieldState.error]}
                    />
                  )}
                  {name === "password" && (
                    <FieldDescription id="password-hint">
                      Use at least 8 characters with a letter and a number.
                    </FieldDescription>
                  )}
                </Field>
              )}
            />
          ))}
          <Button
            type="submit"
            className="h-10 w-full rounded-full font-semibold"
            disabled={!hydrated || loading}
          >
            {loading ? "Updating password…" : "Set new password"}
          </Button>
          <Link
            href={again}
            replace
            className="text-center text-sm font-medium underline-offset-4 hover:underline"
          >
            Request a new link
          </Link>
        </form>
      )}
    </RecoveryCard>
  );
}
