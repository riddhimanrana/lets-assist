"use client";

import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  SearchX,
  Users,
} from "lucide-react";

import { useIsMobile } from "@/hooks/use-mobile";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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

import type { OrganizationMember } from "./members-shared";

type MembersTableInstance = ReturnType<
  typeof useReactTable<OrganizationMember>
>;

export function MembersTable({
  table,
  publicDirectory,
  hasFilters,
  onClearFilters,
}: {
  table: MembersTableInstance;
  publicDirectory: boolean;
  hasFilters: boolean;
  onClearFilters: () => void;
}) {
  const mobile = useIsMobile();
  const rows = table.getRowModel().rows;
  const total = table.getFilteredRowModel().rows.length;

  if (total === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            {hasFilters ? <SearchX /> : <Users />}
          </EmptyMedia>
          <EmptyTitle>
            {hasFilters
              ? "No members match"
              : publicDirectory
                ? "No one is listed"
                : "No members yet"}
          </EmptyTitle>
          <EmptyDescription>
            {hasFilters
              ? "Try a different search or filter."
              : publicDirectory
                ? "People can join this group without appearing in its public directory."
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
    <div className="overflow-hidden rounded-lg border">
      {mobile ? (
        <MobileMembers table={table} />
      ) : (
        <Table aria-label="Members">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="hover:bg-transparent">
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id} className="px-4">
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
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id} className="px-4 py-3">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
        <p className="text-muted-foreground text-sm tabular-nums">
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

const SORT_LABELS: Record<string, string> = {
  member: "Name",
  role: "Role",
  hours: "Hours",
  events: "Events",
  joined_at: "Joined",
  last_activity: "Last activity",
};

/** Use the exact same authorized cells, sorting and pagination on phones. */
function MobileMembers({ table }: { table: MembersTableInstance }) {
  const columns = table
    .getHeaderGroups()
    .flatMap((group) => group.headers)
    .map((header) => header.column)
    .filter((column) => SORT_LABELS[column.id]);
  const sorted = columns.find((column) => column.getIsSorted());
  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b px-3 py-1">
        <span className="text-muted-foreground text-sm">
          {sorted
            ? `${SORT_LABELS[sorted.id]} · ${sorted.getIsSorted() === "desc" ? "Descending" : "Ascending"}`
            : "Member list"}
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button size="sm" variant="ghost" aria-label="Sort members" />
            }
          >
            <ArrowUpDown data-icon="inline-start" /> Sort
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {columns.map((column) => {
              const descending = column.getIsSorted() === "asc";
              return (
                <DropdownMenuItem
                  key={column.id}
                  onClick={() => column.toggleSorting(descending)}
                >
                  {SORT_LABELS[column.id]} ·{" "}
                  {descending ? "Descending" : "Ascending"}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ul aria-label="Members" className="divide-y">
        {table.getRowModel().rows.map((row) => {
          const cells = new Map(
            row.getVisibleCells().map((cell) => [cell.column.id, cell]),
          );
          const render = (id: string) => {
            const cell = cells.get(id);
            return (
              cell && flexRender(cell.column.columnDef.cell, cell.getContext())
            );
          };
          return (
            <li key={row.id} className="grid min-w-0 gap-3 px-4 py-4">
              <div className="flex min-w-0 items-center justify-between gap-3">
                <div className="min-w-0">{render("member")}</div>
                {render("actions")}
              </div>
              {cells.has("email") && (
                <div className="text-sm [overflow-wrap:anywhere]">
                  {render("email")}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {render("role")}
                {render("status")}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                {["hours", "events", "joined_at", "last_activity"]
                  .filter((id) => cells.has(id))
                  .map((id) => (
                    <div key={id} className="min-w-0">
                      <dt className="text-muted-foreground text-xs">
                        {SORT_LABELS[id]}
                      </dt>
                      <dd className="flex min-h-8 items-center text-sm">
                        {render(id)}
                      </dd>
                    </div>
                  ))}
              </dl>
            </li>
          );
        })}
      </ul>
    </>
  );
}
