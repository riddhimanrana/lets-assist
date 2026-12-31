"use client";

import { CircleAlert } from "lucide-react";
import Link from "next/link";

import {
  CalendarDaysIcon,
  PlusIcon,
  SearchIcon,
  useAnimatedIcon,
} from "@/components/icons/animated";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { createProjectSignupHref, discovery } from "@/lib/i18n/discovery";
import { localizedHref, type Locale } from "@/lib/i18n/locale";
import { EmptyStateIcon } from "../EmptyStateIcon";

type Props = { locale?: Locale } & (
  | { state: "error"; onRetry: () => void }
  | { state: "empty" | "filtered"; onClear: () => void }
);

export function ProjectFeedMessage(props: Props) {
  const { locale = "en", state } = props;
  const copy = discovery[locale];
  const createIcon = useAnimatedIcon();

  if (state === "error") {
    return (
      <Empty className="border" role="alert">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CircleAlert aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>{copy.loadError}</EmptyTitle>
          <EmptyDescription>{copy.loadErrorHelp}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button onClick={props.onRetry}>{copy.retry}</Button>
        </EmptyContent>
      </Empty>
    );
  }

  const filtered = state === "filtered";
  return (
    <Empty className="border p-6 sm:p-12" data-tour-id="home-project-list">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <EmptyStateIcon icon={filtered ? SearchIcon : CalendarDaysIcon} />
        </EmptyMedia>
        <EmptyTitle>{copy.empty}</EmptyTitle>
        <EmptyDescription>
          {filtered ? copy.filtered : copy.noProjects}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {filtered ? (
          <Button onClick={props.onClear}>{copy.clearFilters}</Button>
        ) : (
          <div className="flex flex-wrap justify-center gap-3">
            <Link
              href={localizedHref("/organization", locale)}
              className={buttonVariants({ variant: "outline" })}
            >
              {copy.organizations}
            </Link>
            <Link
              href={
                locale === "en"
                  ? "/projects/create"
                  : createProjectSignupHref(locale)
              }
              className={buttonVariants()}
              {...createIcon.triggerProps}
            >
              <PlusIcon
                ref={createIcon.ref}
                size={16}
                data-icon="inline-start"
                aria-hidden="true"
              />
              {copy.create}
            </Link>
          </div>
        )}
      </EmptyContent>
    </Empty>
  );
}
