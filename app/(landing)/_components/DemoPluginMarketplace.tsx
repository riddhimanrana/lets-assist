"use client";
import { useState } from "react";
import { ArrowRight, Check, Puzzle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { describePluginDataAccess } from "@/lib/plugins/plugin-access-description";

export const examplePlugins = {
  city: {
    title: "City API Sync",
    description:
      "Compare park permits with event times before sending volunteers to a site.",
    permissions: describePluginDataAccess({
      dataAccess: [
        {
          schema: "public",
          relation: "projects",
          access: "server-only",
          purpose: "Read event locations and schedules",
        },
        {
          schema: "plugin_data",
          relation: "example_permits",
          access: "server-only",
          purpose: "Save permit reviews for the organization",
        },
      ],
    }),
  },
  welcome: {
    title: "Volunteer orientation",
    description:
      "Give staff a checklist for welcoming new volunteers to their first event.",
    permissions: describePluginDataAccess({
      dataAccess: [
        {
          schema: "public",
          relation: "profiles",
          access: "server-only",
          purpose: "Identify a volunteer by name",
          containsPersonalData: true,
        },
        {
          schema: "plugin_data",
          relation: "example_orientation",
          access: "server-only",
          purpose: "Save completed orientation steps",
          containsPersonalData: true,
        },
      ],
    }),
  },
} as const;
type Key = keyof typeof examplePlugins;
export type DemoPlugins = {
  city: "active" | "paused";
  welcome: "active" | "paused" | "available";
  updated: boolean;
};
export const initialPlugins: DemoPlugins = {
  city: "active",
  welcome: "available",
  updated: false,
};

export function DemoPluginMarketplace({
  plugins,
  onChange,
}: {
  plugins: DemoPlugins;
  onChange: (next: DemoPlugins) => void;
}) {
  const [review, setReview] = useState<Key | null>(null);
  const [message, setMessage] = useState("");
  const target = review ? examplePlugins[review] : null;
  const install = review === "welcome" && plugins.welcome === "available";
  const update = review === "city" && !plugins.updated;
  function save(next: DemoPlugins, notice: string) {
    onChange(next);
    setReview(null);
    setMessage(notice);
  }
  function toggle(key: Key) {
    const active = plugins[key] === "active";
    save(
      { ...plugins, [key]: active ? "paused" : "active" },
      examplePlugins[key].title +
        (active
          ? " is hidden in this demo."
          : " is visible in the sample organization."),
    );
  }
  return (
    <Dialog
      onOpenChange={() => {
        setReview(null);
        setMessage("");
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        <Puzzle data-icon="inline-start" aria-hidden="true" />
        Try plugin setup
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Plugin setup preview</DialogTitle>
          <DialogDescription>
            These two plugins are fictional. Changes stay on this page. Real
            organizations see only the plugins available to them.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3">
          {(["city", "welcome"] as const).map((key) => {
            const plugin = examplePlugins[key];
            const current = plugins[key];
            const installed = current !== "available";
            const canUpdate = key === "city" && !plugins.updated;
            return (
              <section
                key={key}
                aria-label={plugin.title}
                className="grid min-w-0 gap-2 rounded-xl border p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{plugin.title}</h3>
                  <Badge variant={current === "active" ? "success" : "neutral"}>
                    {current === "active"
                      ? "Enabled"
                      : current === "paused"
                        ? "Paused"
                        : "Available"}
                  </Badge>
                </div>
                <p className="text-muted-foreground text-sm">
                  {plugin.description}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={installed ? "outline" : "default"}
                    aria-expanded={review === key}
                    onClick={() => {
                      setMessage("");
                      setReview(review === key ? null : key);
                    }}
                  >
                    {!installed
                      ? "Review access"
                      : canUpdate
                        ? "Review update"
                        : "View access"}
                  </Button>
                  {installed && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => toggle(key)}
                    >
                      {current === "paused"
                        ? "Enable in demo"
                        : "Pause in demo"}
                    </Button>
                  )}
                </div>
                {review === key && target && (
                  <div className="mt-1 grid gap-2 border-t pt-3">
                    <h4 className="text-sm font-medium">
                      What this example would access
                    </h4>
                    <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                      {target.permissions.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    {update && (
                      <p className="text-sm">
                        The sample update adds a side-by-side time comparison.
                        It needs no new permissions.
                      </p>
                    )}
                    {(install || update) && (
                      <Button
                        size="sm"
                        className="w-fit"
                        onClick={() =>
                          install
                            ? save(
                                { ...plugins, welcome: "active" },
                                "Volunteer orientation is ready. Close this preview and choose Volunteer orientation in the sample organization.",
                              )
                            : save(
                                { ...plugins, updated: true },
                                "Sample updated. Open City API Sync to compare the permit and project times.",
                              )
                        }
                      >
                        {install ? "Add to demo" : "Apply sample update"}
                        <ArrowRight data-icon="inline-end" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        <div role="status" className="text-sm">
          {message && (
            <p className="flex items-start gap-2">
              <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {message}
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={() =>
            save(initialPlugins, "The sample plugins have been reset.")
          }
        >
          <RotateCcw data-icon="inline-start" aria-hidden="true" />
          Reset sample plugins
        </Button>
      </DialogContent>
    </Dialog>
  );
}
