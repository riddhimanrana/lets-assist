"use client";

import * as React from "react";
import {
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@/lib/table/legacy";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";

import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { columns } from "./columns";
import { getTrustedMemberApplications } from "../../actions";
import {
  firstPendingPage,
  TRUST_REVIEW_PAGE_SIZE,
  reviewFilters,
  type TrustReviewFilter,
  type TrustReviewPage,
  type TrustReviewRequest,
} from "@/lib/admin/trusted-applications";

const titles: Record<TrustReviewFilter, string> = {
  pending: "Pending",
  approved: "Approved",
  declined: "Denied",
  all: "All applications",
};
type ReadResult = Awaited<ReturnType<typeof getTrustedMemberApplications>>;
type Snapshot = {
  initial: TrustReviewPage;
  query: TrustReviewRequest;
  result: ReadResult;
};

export function DataTable({ initial }: { initial: TrustReviewPage }) {
  const [columnVisibility, setColumnVisibility] =
    React.useState<VisibilityState>({});
  const [query, setQuery] = React.useState(initial.query);
  const [read, setRead] = React.useState<Snapshot | null>(null);
  const onFirstPage =
    query.page === 1 && query.search === "" && query.status === "pending";
  const result = onFirstPage
    ? initial
    : read?.query === query && read.initial === initial
      ? read.result
      : null;
  const loading = !result;

  // Keep personal search terms out of the URL and discard responses from
  // older queries, including reads started before an administrator decision.
  React.useEffect(() => {
    if (onFirstPage) return;
    let ignore = false;
    const timer = setTimeout(
      async () => {
        let next: ReadResult;
        try {
          next = await getTrustedMemberApplications(query);
        } catch {
          next = { error: "We couldn’t check these applications. Try again." };
        }
        if (ignore) return;
        if (next.data && query.page > 1 && !next.data.length) {
          setQuery({
            ...query,
            page: Math.max(1, Math.ceil(next.total / TRUST_REVIEW_PAGE_SIZE)),
          });
          return;
        }
        setRead({ initial, query, result: next });
      },
      query.search ? 300 : 0,
    );
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [initial, onFirstPage, query]);

  const table = useReactTable({
    data: result?.data ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId: (row) => row.user_id,
    onColumnVisibilityChange: setColumnVisibility,
    state: { columnVisibility },
  });
  const pageCount = result?.data
    ? Math.max(1, Math.ceil(result.total / TRUST_REVIEW_PAGE_SIZE))
    : 1;
  return (
    <section className="grid min-w-0 gap-3" aria-label="Application review">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <InputGroup className="min-w-0 grow basis-full sm:basis-60">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            autoComplete="off"
            maxLength={100}
            aria-label="Search applicant name or contact email"
            placeholder="Search name or contact email"
            value={query.search}
            onChange={(event) =>
              setQuery({ ...query, page: 1, search: event.target.value })
            }
          />
        </InputGroup>
        <NativeSelect
          aria-label="Application status"
          value={query.status}
          onChange={(event) =>
            setQuery({
              ...query,
              page: 1,
              status: event.target.value as TrustReviewFilter,
            })
          }
        >
          {reviewFilters.map((value) => (
            <NativeSelectOption key={value} value={value}>
              {titles[value]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button variant="outline" className="shrink-0">
                <SlidersHorizontal data-icon="inline-start" />
                View
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              {table
                .getAllColumns()
                .filter((column) => column.getCanHide())
                .map((column) => {
                  return (
                    <DropdownMenuCheckboxItem
                      key={column.id}
                      className="capitalize"
                      checked={column.getIsVisible()}
                      onCheckedChange={(value) =>
                        column.toggleVisibility(!!value)
                      }
                    >
                      {column.id === "created_at" ? "Applied" : column.id}
                    </DropdownMenuCheckboxItem>
                  );
                })}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {loading ? (
        <div
          className="text-muted-foreground flex min-h-32 items-center justify-center gap-2 text-sm"
          role="status"
        >
          <Spinner />
          Checking applications…
        </div>
      ) : !result.data ? (
        <div role="alert" className="grid gap-3 rounded-lg border p-4 text-sm">
          {result.error}
          <Button
            variant="outline"
            className="w-fit"
            onClick={() => setQuery({ ...query })}
          >
            Try again
          </Button>
        </div>
      ) : !result.data.length ? (
        <div
          role="status"
          className="grid justify-items-center gap-3 rounded-lg border px-4 py-10 text-sm"
        >
          {query.search
            ? "No applications match your search."
            : query.status === "pending"
              ? "No applications are waiting for review."
              : "No applications in this view."}
          {query.search ? (
            <Button
              variant="outline"
              onClick={() => setQuery({ ...query, page: 1, search: "" })}
            >
              Clear search
            </Button>
          ) : (
            query.status !== "all" && (
              <Button
                variant="outline"
                onClick={() => setQuery({ ...firstPendingPage, status: "all" })}
              >
                View all applications
              </Button>
            )
          )}
        </div>
      ) : (
        <>
          <p className="text-muted-foreground text-sm" role="status">
            {result.total} {result.total === 1 ? "application" : "applications"}{" "}
            · {query.status === "pending" ? "Oldest first" : "Newest first"}
          </p>
          <div className="min-w-0 overflow-hidden rounded-lg border">
            <Table className="block w-full lg:table">
              <TableHeader className="sr-only lg:not-sr-only lg:table-header-group">
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow
                    key={headerGroup.id}
                    className="hover:bg-transparent"
                  >
                    {headerGroup.headers.map((header) => {
                      return (
                        <TableHead
                          key={header.id}
                          className="min-w-0 whitespace-normal p-0 lg:p-2 lg:first:pl-4 lg:last:pr-4"
                        >
                          {header.isPlaceholder
                            ? null
                            : flexRender(
                                header.column.columnDef.header,
                                header.getContext(),
                              )}
                        </TableHead>
                      );
                    })}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody className="block lg:table-row-group">
                {table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    className="grid min-w-0 content-start gap-2 p-4 lg:table-row lg:p-0"
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className="min-w-0 whitespace-normal p-0 lg:p-2 lg:first:pl-4 lg:last:pr-4"
                      >
                        {cell.column.id === "created_at" && (
                          <span
                            aria-hidden
                            className="text-muted-foreground mr-1 lg:hidden"
                          >
                            Applied
                          </span>
                        )}
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between gap-2">
            <p className="text-muted-foreground text-sm">
              Page {query.page} of {pageCount}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="icon"
                onClick={() => setQuery({ ...query, page: query.page - 1 })}
                disabled={query.page === 1}
              >
                <ChevronLeft />
                <span className="sr-only">Previous page</span>
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setQuery({ ...query, page: query.page + 1 })}
                disabled={query.page >= pageCount}
              >
                <ChevronRight />
                <span className="sr-only">Next page</span>
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
