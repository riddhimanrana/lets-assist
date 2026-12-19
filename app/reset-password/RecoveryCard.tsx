import type { ReactNode } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function RecoveryCard({
  title,
  description,
  children,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="relative isolate flex min-h-[calc(100svh-4.5rem)] items-center justify-center bg-background px-4 py-10 sm:px-6 lg:px-8">
      <Card className="relative mx-auto w-full max-w-[410px] min-w-0 gap-0 overflow-hidden rounded-2xl py-0">
        <CardHeader className="space-y-2 px-6 pt-7 pb-0 sm:px-7">
          <CardTitle>
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          </CardTitle>
          <CardDescription className="text-sm leading-5">
            {description}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid min-w-0 grid-cols-1 gap-5 p-6 sm:p-7">
          {children}
        </CardContent>
      </Card>
    </section>
  );
}
