"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { useHydrated } from "@/hooks/useHydrated";
import { PageHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  AlertTriangle,
  Calendar,
  MapPin,
  Building2,
  Edit,
  Trash2,
  MoreVertical,
  FileText,
  Plus,
  Clock,
  Send,
} from "lucide-react";
import { toast } from "sonner";
import type { DraftSummary as Draft } from "./library";
import { deleteDraft, publishDraft } from "../create/actions";
const PAGE_SIZE = 12;

function LastSaved({ at }: { at: string }) {
  const local = useHydrated();
  const format = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: local ? undefined : "UTC",
  });
  return (
    <time dateTime={at}>
      Saved {format.format(new Date(at))}
      {local ? null : " UTC"}
    </time>
  );
}

/** A saved draft reopens in the create flow. Its id is not a project id. */
function draftEditorHref(draftId: string) {
  return `/projects/create?draft=${encodeURIComponent(draftId)}`;
}

interface DraftsClientProps {
  drafts: Draft[];
}

export default function DraftsClient({
  drafts: initialDrafts,
}: DraftsClientProps) {
  const ready = useHydrated();
  const router = useRouter();
  const [removed, setRemoved] = useState<string[]>([]);
  const drafts = initialDrafts.filter((draft) => !removed.includes(draft.id));
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [context, setContext] = useState("all");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState<string | null>(null);
  const [draftToDelete, setDraftToDelete] = useState<Draft | null>(null);
  // Why a draft could not be published, by draft id. It stays on the draft
  // until the next attempt so the reason is still there after a toast would be.
  const [publishErrors, setPublishErrors] = useState<Record<string, string>>(
    {},
  );

  const handleDelete = async ({ id: draftId, updatedAt }: Draft) => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await deleteDraft(draftId, updatedAt);
      if (result.error) {
        setDeleteError(result.error);
      } else {
        toast.success("Draft deleted");
        setRemoved((current) => [...current, draftId]);
      }
    } catch {
      setDeleteError("Please try again.");
    } finally {
      setDeleting(false);
    }
  };

  const handlePublish = async ({ id: draftId, updatedAt }: Draft) => {
    setIsPublishing(draftId);
    setPublishErrors(({ [draftId]: _cleared, ...rest }) => rest);
    try {
      const result = await publishDraft(draftId, updatedAt);
      if ("error" in result && result.error) {
        const message = result.error;
        setPublishErrors((current) => ({ ...current, [draftId]: message }));
      } else if ("success" in result && result.success && result.id) {
        if ("draftRetained" in result && result.draftRetained) {
          toast.warning(result.message);
        } else {
          toast.success("Project published successfully!");
        }
        router.push(result.publishedHref ?? `/projects/${result.id}`);
      }
    } catch {
      setPublishErrors((current) => ({
        ...current,
        [draftId]: "This draft could not be published. Please try again.",
      }));
    } finally {
      setIsPublishing(null);
    }
  };

  const contexts = new Map(
    drafts.map((draft) => [
      draft.organization?.id ?? "personal",
      draft.organization?.name ?? "Personal projects",
    ]),
  );
  const activeContext = contexts.has(context) ? context : "all";
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean);
  const matches = drafts.filter((draft) => {
    if (
      activeContext !== "all" &&
      activeContext !== (draft.organization?.id ?? "personal")
    )
      return false;
    const haystack = [
      draft.title,
      draft.description,
      draft.location,
      draft.organization?.name,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((word) => haystack.includes(word));
  });
  const lastPage = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, lastPage);
  const start = (currentPage - 1) * PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE);
  const clear = () => {
    setQuery("");
    setContext("all");
    setPage(1);
  };
  const busy = !ready || !!(isPublishing || deleting);

  const header = (
    <PageHeader
      title="My drafts"
      description={
        drafts.length === 0
          ? "Projects you've started but haven't published yet"
          : `${drafts.length} ${drafts.length === 1 ? "draft" : "drafts"} saved`
      }
      actions={
        <Link href="/projects/create" className={cn(buttonVariants())}>
          <Plus data-icon="inline-start" aria-hidden="true" />
          New project
        </Link>
      }
    />
  );

  if (drafts.length === 0) {
    return (
      <div className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-4 px-4 py-8 sm:px-6">
        {header}
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No drafts yet</EmptyTitle>
            <EmptyDescription>
              Save a project as a draft while you create it, and it will wait
              for you here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-4xl grid-cols-1 gap-4 px-4 py-8 sm:px-6">
      {header}

      <div className="grid min-w-0 gap-3">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
          <Input
            type="search"
            readOnly={!ready}
            value={query}
            onChange={(event) => {
              setQuery(event.currentTarget.value);
              setPage(1);
            }}
            aria-label="Search drafts"
            placeholder="Search by title, place or organization"
            className="min-w-0 flex-1"
          />
          {contexts.size > 1 ? (
            <NativeSelect
              className="w-full min-w-0 sm:w-52"
              aria-label="Filter by organization"
              disabled={!ready}
              value={activeContext}
              onChange={(event) => {
                setContext(event.currentTarget.value);
                setPage(1);
              }}
            >
              <NativeSelectOption value="all">All projects</NativeSelectOption>
              {[...contexts]
                .sort((a, b) => a[1].localeCompare(b[1]))
                .map(([id, name]) => (
                  <NativeSelectOption key={id} value={id}>
                    {name}
                  </NativeSelectOption>
                ))}
            </NativeSelect>
          ) : null}
        </div>
        <div className="text-muted-foreground flex min-h-7 flex-wrap items-center justify-between gap-2 text-sm">
          <span role="status">
            {matches.length
              ? `${start + 1}–${start + visible.length} of ${matches.length} · Most recent first`
              : "No matching drafts"}
          </span>
          {query || activeContext !== "all" ? (
            <Button size="sm" variant="ghost" onClick={clear}>
              Clear filters
            </Button>
          ) : null}
        </div>
      </div>
      {deleteError ? (
        <Alert role="alert" variant="destructive">
          <AlertTitle>Couldn't delete the draft</AlertTitle>
          <AlertDescription>{deleteError}</AlertDescription>
        </Alert>
      ) : null}
      {matches.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No drafts match these filters</EmptyTitle>
            <EmptyDescription>
              Try a shorter search or choose another organization.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-4">
        {visible.map((draft) => {
          return (
            <Card key={draft.id} className="gap-3 px-4">
              <div className="flex items-start gap-4">
                {/* The single column is minmax(0, 1fr): an implicit auto
                    track grows to the unwrapped title and pushes it under
                    the actions trigger on narrow phones. */}
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 truncate text-base font-semibold">
                      {draft.title || "Untitled draft"}
                    </h2>
                    <Badge variant="neutral">Draft</Badge>
                  </div>

                  <div className="text-muted-foreground flex min-w-0 items-center gap-2 text-sm">
                    <Building2 className="size-4 shrink-0" aria-hidden="true" />
                    <span className="wrap-anywhere">
                      {draft.organization?.name ?? "Personal project"}
                    </span>
                  </div>

                  <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    <div className="flex items-center gap-1">
                      <Calendar className="size-4" aria-hidden="true" />
                      {draft.schedule}
                    </div>
                    {draft.location && (
                      <div className="flex min-w-0 items-center gap-1">
                        <MapPin
                          className="size-4 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="max-w-50 truncate">
                          {draft.location}
                        </span>
                      </div>
                    )}
                    <div className="flex min-w-0 items-center gap-1">
                      <Clock className="size-4" aria-hidden="true" />
                      <LastSaved at={draft.updatedAt} />
                    </div>
                  </div>

                  <p className="text-muted-foreground line-clamp-2 text-sm wrap-anywhere">
                    {draft.description || "No description yet"}
                  </p>
                </div>

                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={busy}
                    aria-label={`Actions for ${draft.title || "untitled draft"}`}
                    className={cn(
                      buttonVariants({ variant: "ghost", size: "icon" }),
                      "shrink-0",
                    )}
                  >
                    <MoreVertical aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {/* The link is the menu item itself, so arrow keys and
                        Enter reach it. A nested link is not a menu item. */}
                    <DropdownMenuItem
                      render={<Link href={draftEditorHref(draft.id)} />}
                    >
                      <Edit aria-hidden="true" />
                      Continue editing
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handlePublish(draft)}
                      disabled={busy}
                    >
                      <Send aria-hidden="true" />
                      {isPublishing === draft.id
                        ? "Publishing..."
                        : "Publish now"}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={busy}
                      onClick={() => setDraftToDelete(draft)}
                    >
                      <Trash2 aria-hidden="true" />
                      Delete draft
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>

              {publishErrors[draft.id] ? (
                <Alert variant="destructive" role="alert">
                  <AlertTriangle aria-hidden="true" />
                  <AlertTitle>This draft is not ready to publish</AlertTitle>
                  <AlertDescription>
                    {publishErrors[draft.id]}{" "}
                    <Link
                      href={draftEditorHref(draft.id)}
                      className="font-medium underline underline-offset-4"
                    >
                      Continue editing
                    </Link>
                  </AlertDescription>
                </Alert>
              ) : null}

              {/* Quick actions on phones, where the menu is easy to miss. */}
              <div className="flex gap-2 sm:hidden">
                <Link
                  href={draftEditorHref(draft.id)}
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "flex-1",
                  )}
                >
                  <Edit data-icon="inline-start" aria-hidden="true" />
                  Edit
                </Link>
                <Button
                  size="sm"
                  className="flex-1"
                  onClick={() => handlePublish(draft)}
                  disabled={busy}
                >
                  <Send data-icon="inline-start" aria-hidden="true" />
                  Publish
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      {lastPage > 1 ? (
        <nav
          aria-label="Draft pages"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <Button
            size="sm"
            variant="outline"
            disabled={!ready || currentPage === 1}
            onClick={() => setPage(currentPage - 1)}
          >
            Previous
          </Button>
          <span className="text-muted-foreground text-sm">
            {currentPage} of {lastPage}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={!ready || currentPage === lastPage}
            onClick={() => setPage(currentPage + 1)}
          >
            Next
          </Button>
        </nav>
      ) : null}
      <AlertDialog
        open={!!draftToDelete}
        onOpenChange={(open) => !open && setDraftToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this draft?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete “{draftToDelete?.title}”. This action
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (draftToDelete) {
                  handleDelete(draftToDelete);
                  setDraftToDelete(null);
                }
              }}
              variant="destructive"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
