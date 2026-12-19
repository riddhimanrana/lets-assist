"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { FileText, Loader2, MoreVertical, Save, X } from "lucide-react";
import { toast } from "sonner";

import { FoldersIcon, useAnimatedIcon } from "@/components/icons/animated";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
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
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Item, ItemActions, ItemGroup } from "@/components/ui/item";
import type { DraftPreview as Draft, RecentDrafts } from "../drafts/library";
import { deleteDraft, publishDraft } from "./actions";

/**
 * The header button that opens the drafts panel. It is its own component so
 * the drawer and the sheet each get an icon that plays on their own trigger.
 */
function DraftsTrigger({
  count,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  ...props
}: { count: number } & React.ComponentProps<typeof Button>) {
  const icon = useAnimatedIcon();

  return (
    <Button
      variant="outline"
      {...props}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        icon.triggerProps.onMouseEnter();
      }}
      onMouseLeave={(event) => {
        onMouseLeave?.(event);
        icon.triggerProps.onMouseLeave();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        icon.triggerProps.onFocus();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        icon.triggerProps.onBlur();
      }}
    >
      <FoldersIcon
        ref={icon.ref}
        size={16}
        data-icon="inline-start"
        aria-hidden="true"
      />
      Drafts
      {count > 0 ? (
        <Badge variant="secondary" className="tabular-nums">
          {count}
        </Badge>
      ) : null}
    </Button>
  );
}

interface DraftsSidebarProps {
  initialDrafts: RecentDrafts;
  /** Saves the project being edited as a new draft. */
  onSaveDraft: () => void;
  isSavingDraft: boolean;
  saveDraftDisabled: boolean;
  /** Why saving is unavailable right now, shown under the button. */
  saveDraftBlockedReason?: string;
}

export default function DraftsSidebar({
  initialDrafts,
  onSaveDraft,
  isSavingDraft,
  saveDraftDisabled,
  saveDraftBlockedReason,
}: DraftsSidebarProps) {
  const router = useRouter();
  const [removedDraftIds, setRemovedDraftIds] = useState<string[]>([]);
  const drafts = initialDrafts.items.filter(
    (draft) => !removedDraftIds.includes(draft.id),
  );
  const [isDeleting, setIsDeleting] = useState<string | null>(null);
  const [isPublishing, setIsPublishing] = useState<string | null>(null);
  const [isOpenDesktop, setIsOpenDesktop] = useState(false);
  const [isOpenMobile, setIsOpenMobile] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState<Draft | null>(null);

  const handleDelete = async ({ id: draftId, updatedAt }: Draft) => {
    setIsDeleting(draftId);
    try {
      const result = await deleteDraft(draftId, updatedAt);
      if (result.error) {
        toast.error(result.error);
      } else {
        toast.success("Draft deleted");
        // Update local state and keep the sheet/drawer open
        setRemovedDraftIds((ids) => [...ids, draftId]);
        setDeleteDialogOpen(null);
        // Refresh the page data in the background
        router.refresh();
      }
    } catch (error) {
      safeConsole.error("Delete error:", error);
      toast.error("Failed to delete draft");
    } finally {
      setIsDeleting(null);
    }
  };

  const handlePublish = async ({ id: draftId, updatedAt }: Draft) => {
    setIsPublishing(draftId);
    try {
      const result = await publishDraft(draftId, updatedAt);
      if ("error" in result && result.error) {
        toast.error(result.error);
      } else if ("success" in result && result.success && result.id) {
        if ("draftRetained" in result && result.draftRetained) {
          // The draft is still saved, so it stays in the list.
          toast.warning(result.message);
        } else {
          toast.success("Project published successfully!");
          // Update local state
          setRemovedDraftIds((ids) => [...ids, draftId]);
        }
        router.push(result.publishedHref ?? `/projects/${result.id}`);
      }
    } catch (error) {
      safeConsole.error("Publish error:", error);
      toast.error("Failed to publish project");
    } finally {
      setIsPublishing(null);
    }
  };

  const handleContinue = (draftId: string) => {
    setIsOpenDesktop(false);
    setIsOpenMobile(false);
    router.push(`/projects/create?draft=${draftId}`);
  };

  const renderDraft = (draft: Draft) => (
    <Item key={draft.id} variant="outline" size="sm" className="flex-nowrap">
      <button
        type="button"
        onClick={() => handleContinue(draft.id)}
        className="group/draft focus-visible:ring-ring/50 flex min-h-9 min-w-0 flex-1 flex-col justify-center gap-0.5 rounded-sm text-left outline-none focus-visible:ring-[3px]"
      >
        <span className="max-w-full truncate text-sm leading-snug font-medium underline-offset-4 group-hover/draft:underline">
          {draft.title || "Untitled"}
        </span>
        <span className="text-muted-foreground max-w-full truncate text-sm">
          {draft.schedule}
          {draft.location ? ` · ${draft.location}` : ""}
        </span>
      </button>
      <ItemActions>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Actions for ${draft.title || "Untitled"}`}
              >
                <MoreVertical aria-hidden="true" />
              </Button>
            }
          />
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem onClick={() => handleContinue(draft.id)}>
              Continue editing
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => handlePublish(draft)}
              disabled={!!isPublishing || !!isDeleting}
            >
              {isPublishing === draft.id ? "Publishing..." : "Publish"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              disabled={!!isPublishing || !!isDeleting}
              onClick={() => setDeleteDialogOpen(draft)}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ItemActions>
    </Item>
  );

  const total =
    initialDrafts.total - (initialDrafts.items.length - drafts.length);
  const draftCountLabel =
    total > drafts.length
      ? `Showing ${drafts.length} of ${total} drafts, most recent first`
      : `${total} draft${total !== 1 ? "s" : ""} saved`;

  // The panel body, shared by the phone drawer and the desktop sheet.
  const panelBody = (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <div className="grid gap-2">
        <Button
          variant="outline"
          onClick={onSaveDraft}
          disabled={saveDraftDisabled}
          className="w-full"
        >
          {isSavingDraft ? (
            <Loader2
              data-icon="inline-start"
              aria-hidden="true"
              className="animate-spin"
            />
          ) : (
            <Save data-icon="inline-start" aria-hidden="true" />
          )}
          Save as new draft
        </Button>
        {saveDraftBlockedReason ? (
          <p className="text-muted-foreground text-sm">
            {saveDraftBlockedReason}
          </p>
        ) : null}
      </div>

      <Link
        href="/projects/drafts"
        className="justify-self-start text-sm font-medium underline underline-offset-4"
      >
        View all drafts
      </Link>
      {total === 0 ? (
        <Empty className="border py-10">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FileText />
            </EmptyMedia>
            <EmptyTitle>No drafts yet</EmptyTitle>
            <EmptyDescription>
              Save your current project as a draft and it will appear here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ItemGroup className="min-w-0 gap-2">
          {drafts.map(renderDraft)}
        </ItemGroup>
      )}
    </div>
  );

  return (
    <>
      {/* Delete confirmation dialog */}
      <AlertDialog
        open={!!deleteDialogOpen}
        onOpenChange={(open) => {
          if (!open) setDeleteDialogOpen(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete draft?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete “{deleteDialogOpen?.title}”.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteDialogOpen(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (deleteDialogOpen) {
                  handleDelete(deleteDialogOpen);
                }
              }}
              disabled={!!isDeleting}
              variant="destructive"
            >
              {isDeleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Phone: drawer */}
      <div className="md:hidden">
        <Drawer open={isOpenMobile} onOpenChange={setIsOpenMobile}>
          <DrawerTrigger asChild>
            <DraftsTrigger count={total} />
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader className="relative px-14 pb-2">
              <DrawerTitle>My drafts</DrawerTitle>
              <DrawerClose asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="absolute top-2 right-3"
                  aria-label="Close"
                >
                  <X aria-hidden="true" />
                </Button>
              </DrawerClose>
              <DrawerDescription>{draftCountLabel}</DrawerDescription>
            </DrawerHeader>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-6">
              {panelBody}
            </div>
          </DrawerContent>
        </Drawer>
      </div>

      {/* Desktop: sheet */}
      <div className="hidden md:block">
        <Sheet open={isOpenDesktop} onOpenChange={setIsOpenDesktop}>
          <SheetTrigger render={<DraftsTrigger count={total} />} />
          <SheetContent side="right" className="w-full sm:max-w-md">
            <SheetHeader>
              <SheetTitle>My drafts</SheetTitle>
              <SheetDescription>{draftCountLabel}</SheetDescription>
            </SheetHeader>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4">
              {panelBody}
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
