"use client";

import { Fragment, useRef, useState } from "react";
import Link from "next/link";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAuth } from "@/hooks/useAuth";
import { ReadLoadError } from "@/components/projects/ReadLoadError";
import { Skeleton } from "@/components/ui/skeleton";
import type { DisplaySnapshot } from "@/lib/plugins/plugin-display-preferences";

import { PageHeader } from "@/components/layout/PageHeader";
import { SettingsSection } from "@/components/layout/SettingsSection";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSeparator,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import type { PlatformPluginSource } from "@/types";

import {
  setPluginContentVisibility,
  setPluginSourceVisibility,
} from "./actions";
import { EmptyStateIcon } from "@/components/organization/EmptyStateIcon";

interface PluginContentSettingsProps {
  accountId: string;
  preferences: DisplaySnapshot;
  sources: PlatformPluginSource[];
}

export function PluginContentSettings({
  accountId,
  preferences,
  sources,
}: PluginContentSettingsProps) {
  const { user, loading } = useAuth();
  const [saved, setSaved] = useState(preferences);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const busy = useRef(false);
  const showAll = saved.showPluginContent;
  const hidden = new Set(saved.hiddenPluginKeys);
  const enabled = sources.filter(
    (source) => !hidden.has(source.pluginKey),
  ).length;
  if (loading)
    return (
      <Skeleton className="h-64 w-full" aria-label="Checking your account" />
    );
  if (user?.id !== accountId)
    return (
      <ReadLoadError
        title="Your account changed"
        description="Reload the settings for the current account."
      />
    );

  async function save(next: boolean, source?: PlatformPluginSource) {
    if (busy.current || problem) return;
    busy.current = true;
    setPending(true);
    setConfirmation("");
    try {
      const expected = { accountId, revision: saved.revision };
      const result = source
        ? await setPluginSourceVisibility(source.pluginKey, next, expected)
        : await setPluginContentVisibility(next, expected);
      if ("error" in result) {
        setProblem(result.error);
        return;
      }
      setSaved(result.preferences);
      setConfirmation(
        `${source?.name ?? "Organization content"} ${next ? "enabled" : "hidden"}.`,
      );
    } catch {
      setProblem(
        "Couldn’t confirm your changes. Reload your preferences to check.",
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <>
      <PageHeader
        title="Organization content"
        description="Choose which organization posts and cards you see on Home and your dashboard."
      />

      <SettingsSection
        title="Home and dashboard"
        description={
          <>
            Your membership and access stay the same. Adjust alerts separately
            in{" "}
            <Link
              href="/account/notifications"
              className="text-primary underline underline-offset-4"
            >
              notification settings
            </Link>
            .
          </>
        }
        contentClassName="gap-0 px-0"
        footerHint={
          <span role="status">
            {pending
              ? "Saving…"
              : confirmation || "Each switch saves automatically."}
          </span>
        }
      >
        {problem && (
          <div className="px-4 pb-2">
            <Alert variant="warning">
              <AlertTitle>Check your saved choices</AlertTitle>
              <AlertDescription>
                {problem}{" "}
                <button
                  className="w-fit font-medium underline underline-offset-4"
                  type="button"
                  onClick={() => window.location.reload()}
                >
                  Reload settings
                </button>
              </AlertDescription>
            </Alert>
          </div>
        )}
        <Item className="flex-nowrap">
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-none">
              <Label htmlFor="show-plugin-content" className="leading-snug">
                Show organization content on your home and dashboard
              </Label>
            </ItemTitle>
          </ItemContent>
          <ItemActions>
            <Switch
              id="show-plugin-content"
              checked={showAll}
              disabled={pending || !!problem}
              onCheckedChange={(checked) => save(checked)}
              aria-describedby="plugin-content-consequence"
            />
          </ItemActions>
        </Item>

        <ItemSeparator className="my-0" />

        <div className="grid gap-1 px-4 pt-4">
          <h2 className="text-sm font-medium">Sections</h2>
          <p
            id="plugin-content-consequence"
            className="text-muted-foreground text-sm"
          >
            {showAll
              ? sources.length
                ? `${enabled} of ${sources.length} enabled. Each choice applies across the listed organizations.`
                : "Available sections will appear here."
              : "All sections are hidden. Your individual choices are saved for when you turn them back on."}
          </p>
        </div>

        {sources.length === 0 ? (
          <Empty className="p-6">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <EmptyStateIcon name="blocks" />
              </EmptyMedia>
              <EmptyTitle>Nothing to manage yet</EmptyTitle>
              <EmptyDescription>
                None of your active organizations currently offers a section for
                your account. You can still visit{" "}
                <Link
                  className="text-primary underline underline-offset-4"
                  href="/organization"
                >
                  your organizations
                </Link>
                .
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ItemGroup className="gap-0">
            {sources.map((source, index) => {
              const visible = !hidden.has(source.pluginKey);
              // Naming the organization only helps when it says
              // something the plugin name has not already said.
              const sourceLine =
                source.organizationNames.length === 1 &&
                source.organizationNames[0] === source.name
                  ? null
                  : source.organizationNames.join(", ");
              return (
                <Fragment key={source.pluginKey}>
                  {index > 0 ? <ItemSeparator className="my-0" /> : null}
                  <Item className="flex-nowrap">
                    <ItemContent className="min-w-0">
                      <ItemTitle className="line-clamp-none">
                        <Label
                          htmlFor={`plugin-${source.pluginKey}`}
                          className="leading-snug"
                        >
                          {source.name}
                        </Label>
                      </ItemTitle>
                      {sourceLine && (
                        <ItemDescription className="line-clamp-none [overflow-wrap:anywhere]">
                          From {sourceLine}
                        </ItemDescription>
                      )}
                      <ItemDescription
                        className="line-clamp-none"
                        id={`appears-${source.pluginKey}`}
                      >
                        {source.surfaces
                          .map((surface) =>
                            surface === "platform.home.feed"
                              ? "Home feed"
                              : "Dashboard",
                          )
                          .join(" · ")}
                        {!showAll &&
                          (visible
                            ? " · Enabled when content returns"
                            : " · Hidden individually")}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Switch
                        id={`plugin-${source.pluginKey}`}
                        aria-describedby={`appears-${source.pluginKey}`}
                        checked={showAll && visible}
                        disabled={pending || !!problem || !showAll}
                        onCheckedChange={(checked) => save(checked, source)}
                      />
                    </ItemActions>
                  </Item>
                </Fragment>
              );
            })}
          </ItemGroup>
        )}
      </SettingsSection>
    </>
  );
}
