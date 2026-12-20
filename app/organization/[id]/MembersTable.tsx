"use client";

import { ChevronLeft, ChevronRight, SearchX, Users } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/components/ui/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { flexRender, type useReactTable } from "@/lib/table/legacy";
import { cn } from "@/lib/utils";

import type { OrganizationMember } from "./members-shared";

type MembersTableInstance = ReturnType<
  typeof useReactTable<OrganizationMember>
>;

// Keep one set of role-checked cells and controls at every width.
const phoneCells: Record<string, string> = {
  member: "max-sm:col-span-full",
  actions:
    "max-sm:absolute max-sm:top-3 max-sm:right-3 sm:bg-background sm:sticky sm:right-0",
  email: "max-sm:col-span-full max-sm:whitespace-normal max-sm:wrap-anywhere",
  hours: "max-sm:flex max-sm:items-center",
};

const phoneLabels: Record<string, string> = {
  hours: "Hours",
  events: "Events",
  joined_at: "Joined",
  last_activity: "Last activity",
};

export function MembersTable({
  table,
  hasFilters,
  searchingDirectory,
  onClearFilters,
}: {
  table: MembersTableInstance;
  hasFilters: boolean;
  searchingDirectory: boolean;
  onClearFilters: () => void;
}) {
  const rows = table.getRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;

  if (total === 0) {
    if (searchingDirectory)
      return (
        <p role="status" className="text-muted-foreground text-sm">
          Searching member emails…
        </p>
      );
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {hasFilters ? <SearchX /> : <Users />}
          </EmptyMedia>
          <EmptyTitle>
            {hasFilters ? "No members match" : "No members yet"}
          </EmptyTitle>
          <EmptyDescription>
            {hasFilters
              ? "Try a different search or filter."
              : "People who join this organization will show up here."}
          </EmptyDescription>
        </EmptyHeader>
        {hasFilters && (
          <EmptyContent>
            <Button variant="outline" onClick={onClearFilters}>
              Clear filters
            </Button>
          </EmptyContent>
        )}
      </Empty>
    );
  }

  const { pageIndex, pageSize } = table.getState().pagination;
  const first = pageIndex * pageSize + 1;
  const last = first + rows.length - 1;

  return (
    <div className="overflow-hidden rounded-lg border sm:[&>[data-slot=table-container]]:scroll-pr-18">
      <Table aria-label="Members" className="max-sm:block">
        <TableHeader className="max-sm:block">
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow
              key={headerGroup.id}
              className="hover:bg-transparent max-sm:flex max-sm:flex-wrap max-sm:gap-x-2 max-sm:px-3 max-sm:py-1"
            >
              {headerGroup.headers.map((header) => (
                <TableHead
                  key={header.id}
                  className={cn(
                    "sm:px-4",
                    header.column.id === "actions" &&
                      "sm:bg-background sm:sticky sm:right-0",
                    ["actions", "email", "status"].includes(header.column.id)
                      ? "max-sm:sr-only"
                      : "max-sm:h-auto max-sm:p-0",
                  )}
                  aria-sort={
                    header.column.getIsSorted() === "asc"
                      ? "ascending"
                      : header.column.getIsSorted() === "desc"
                        ? "descending"
                        : undefined
                  }
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody className="max-sm:block">
          {rows.map((row) => (
            <TableRow
              key={row.id}
              className="max-sm:relative max-sm:grid max-sm:grid-cols-2 max-sm:items-center max-sm:gap-2 max-sm:px-4 max-sm:py-3"
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell
                  key={cell.id}
                  className={cn(
                    "max-sm:min-w-0 max-sm:p-0 sm:px-4 sm:py-3",
                    phoneCells[cell.column.id],
                  )}
                >
                  {phoneLabels[cell.column.id] && (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "text-muted-foreground mr-1 text-xs sm:hidden",
                        (cell.column.id === "joined_at" ||
                          cell.column.id === "last_activity") &&
                          "block",
                      )}
                    >
                      {phoneLabels[cell.column.id]}
                    </span>
                  )}
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
        <p role="status" className="text-muted-foreground text-sm tabular-nums">
          {first}–{last} of {total}
        </p>
        <Pagination className="mx-0 w-auto justify-end">
          <PaginationContent>
            <PaginationItem>
              <Button
                variant="outline"
                aria-label="Go to previous page"
                onClick={() => table.previousPage()}
                disabled={!table.getCanPreviousPage()}
              >
                <ChevronLeft data-icon="inline-start" />
                <span className="hidden sm:block">Previous</span>
              </Button>
            </PaginationItem>
            <PaginationItem>
              <Button
                variant="outline"
                aria-label="Go to next page"
                onClick={() => table.nextPage()}
                disabled={!table.getCanNextPage()}
              >
                <span className="hidden sm:block">Next</span>
                <ChevronRight data-icon="inline-end" />
              </Button>
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    </div>
  );
}
