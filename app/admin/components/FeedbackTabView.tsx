"use client";

import { Search } from "lucide-react";

import { StatStrip } from "@/components/layout/SettingsSection";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/useHydrated";
import {
  initialQuery,
  type FeedbackPage,
  type FeedbackQuery,
  type ModerationStatus,
} from "./FeedbackTabModel";

type SortOrder = FeedbackQuery["order"];

// Base UI shows the raw value in the trigger unless the root knows the labels.
const TYPE_OPTIONS = [
  { value: "all", label: "All types" },
  { value: "issue", label: "Issues" },
  { value: "idea", label: "Ideas" },
  { value: "experience", label: "Ratings" },
  { value: "other", label: "Other" },
];

const STATUS_OPTIONS: Array<{
  value: "all" | ModerationStatus;
  label: string;
}> = [
  { value: "all", label: "All statuses" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "flagged", label: "Flagged" },
  { value: "archived", label: "Archived" },
];

const SORT_OPTIONS: Array<{ value: SortOrder; label: string }> = [
  { value: "pending_first", label: "Pending first" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
];

export function FeedbackTabView({
  query,
  page,
  onChange,
  loading,
  writing,
  warning,
  loadError,
  children,
}: {
  query: FeedbackQuery;
  page: FeedbackPage;
  onChange: (query: FeedbackQuery) => void;
  loading: boolean;
  writing: boolean;
  warning?: string;
  loadError?: string;
  children: ReactNode;
}) {
  const ready = useHydrated();
  const { counts, matched, pageSize } = page;
  const start = (page.page - 1) * pageSize;
  const filter = (values: Partial<FeedbackQuery>) =>
    onChange({ ...query, ...values, page: 1 });
  const pageDisabled = !ready || loading || writing || !!loadError;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      {!loadError && (
        <div className="min-w-0">
          <StatStrip
            items={[
              { label: "Total", value: counts.total.toLocaleString() },
              { label: "Pending", value: counts.pending.toLocaleString() },
              { label: "Approved", value: counts.approved.toLocaleString() },
              { label: "Flagged", value: counts.flagged.toLocaleString() },
              { label: "Archived", value: counts.archived.toLocaleString() },
            ]}
          />
          {query.search || query.type !== "all" ? (
            <p className="text-muted-foreground mt-2 text-xs">
              Counts include all statuses for this search and type.
            </p>
          ) : null}
        </div>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-3">
        <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
          <InputGroup className="sm:col-span-3 lg:col-span-1">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search feedback"
              type="search"
              readOnly={!ready || writing}
              maxLength={120}
              placeholder="Search feedback or people"
              value={query.search}
              onChange={(e) => filter({ search: e.target.value })}
            />
          </InputGroup>

          <Select
            items={TYPE_OPTIONS}
            disabled={!ready || writing}
            value={query.type}
            onValueChange={(val) =>
              val && filter({ type: val as FeedbackQuery["type"] })
            }
          >
            <SelectTrigger aria-label="Type" className="w-full lg:w-40">
              <SelectValue placeholder="Type" />
            </SelectTrigger>
            <SelectContent>
              {TYPE_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            items={STATUS_OPTIONS}
            disabled={!ready || writing}
            value={query.status}
            onValueChange={(val) =>
              val && filter({ status: val as FeedbackQuery["status"] })
            }
          >
            <SelectTrigger
              aria-label="Moderation status"
              className="w-full lg:w-44"
            >
              <SelectValue placeholder="Moderation status" />
            </SelectTrigger>
            <SelectContent>
              {STATUS_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            items={SORT_OPTIONS}
            disabled={!ready || writing}
            value={query.order}
            onValueChange={(val) => val && filter({ order: val as SortOrder })}
          >
            <SelectTrigger aria-label="Sort" className="w-full lg:w-44">
              <SelectValue placeholder="Sort" />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
          <span role="status" className="text-muted-foreground">
            {writing
              ? "Saving review…"
              : loading
                ? "Loading feedback…"
                : loadError
                  ? "Feedback unavailable"
                  : matched
                    ? `${start + 1}–${start + page.data.length} of ${matched.toLocaleString()} submissions`
                    : "No matching feedback"}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {(query.search ||
              query.type !== "all" ||
              query.status !== "all") && (
              <Button
                variant="ghost"
                size="sm"
                disabled={!ready || writing}
                onClick={() => onChange(initialQuery)}
              >
                Clear filters
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={!ready || writing || loading}
              onClick={() => onChange(query)}
            >
              Refresh queue
            </Button>
            {!loadError && matched > pageSize && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pageDisabled || page.page <= 1}
                  onClick={() => onChange({ ...query, page: page.page - 1 })}
                >
                  Previous page
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pageDisabled || start + pageSize >= matched}
                  onClick={() => onChange({ ...query, page: page.page + 1 })}
                >
                  Next page
                </Button>
              </>
            )}
          </div>
        </div>
        {warning && (
          <p
            className="border-destructive/40 text-destructive rounded-lg border p-3 text-sm"
            role="alert"
          >
            {warning}
          </p>
        )}
        {loadError ? (
          <p className="text-destructive text-sm" role="alert">
            {loadError}
          </p>
        ) : (
          <div
            aria-busy={loading || writing}
            inert={pageDisabled}
            className="min-w-0 aria-busy:opacity-60"
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}
