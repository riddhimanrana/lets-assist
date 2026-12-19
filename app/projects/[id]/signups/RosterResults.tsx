"use client";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Mail,
  Search,
  UserRoundSearch,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import { NativeSelect } from "@/components/ui/native-select";
import { useHydrated } from "@/hooks/useHydrated";
import {
  filterRoster,
  groupRoster,
  initialRosterFilters,
  rosterPage,
  rosterPageSize,
  type RosterFilters,
  type SignupProject,
  type OrganizerSignup,
} from "./signups-format";
import dynamic from "next/dynamic";

// Validate addresses only when a coordinator asks to copy or draft a message.
const VolunteerContactDialog = dynamic(
  () =>
    import("./VolunteerContactDialog").then(
      (module) => module.VolunteerContactDialog,
    ),
  {
    loading: () => (
      <p className="text-muted-foreground text-sm" role="status">
        Preparing recipient list…
      </p>
    ),
  },
);

type Props = {
  project: SignupProject;
  signups: OrganizerSignup[];
  initialContact: boolean;
  busy: boolean;
  renderTable: (
    rows: OrganizerSignup[],
    direction: RosterFilters["sort"],
    onSort: () => void,
    shift: string,
  ) => ReactNode;
};

export function RosterResults({
  project,
  signups,
  initialContact,
  busy,
  renderTable,
}: Props) {
  const hydrated = useHydrated();
  const [filters, setFilters] = useState(initialRosterFilters);
  const [pageIndex, setPageIndex] = useState(0);
  const [contact, setContact] = useState(initialContact);
  const heading = useRef<HTMLParagraphElement>(null);
  const shifts = useMemo(
    () => groupRoster(project, signups),
    [project, signups],
  );
  const { matched, groups } = useMemo(
    () => filterRoster(shifts, filters),
    [shifts, filters],
  );
  const pages = Math.ceil(matched.length / rosterPageSize);
  const page = Math.max(0, Math.min(pageIndex, pages - 1));
  const visible = rosterPage(groups, page);
  const filtered = filters.query || filters.shift || filters.status !== "all";

  function update(partial: Partial<RosterFilters>) {
    setFilters((current) => ({ ...current, ...partial }));
    setPageIndex(0);
  }
  function navigate(index: number) {
    setPageIndex(index);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }
  function toggleSort() {
    update({ sort: filters.sort === "asc" ? "desc" : "asc" });
  }

  return (
    <section
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4"
      aria-label="Signups"
    >
      {contact && (
        <VolunteerContactDialog
          title={project.title}
          signups={matched}
          onClose={() => setContact(false)}
        />
      )}
      <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Name, username or email"
            aria-label="Search signups by name or email"
            value={filters.query}
            onChange={(event) => update({ query: event.target.value })}
          />
        </InputGroup>
        {shifts.length > 1 ? (
          <NativeSelect
            className="w-full min-w-0"
            aria-label="Filter by shift"
            value={filters.shift}
            onChange={(event) => update({ shift: event.target.value })}
          >
            <option value="">All shifts</option>
            {shifts.map((shift) => (
              <option key={shift.id} value={shift.id}>
                {shift.label} ({shift.rows.length})
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <NativeSelect
          className="w-full min-w-0"
          aria-label="Filter by signup status"
          value={filters.status}
          onChange={(event) =>
            update({ status: event.target.value as RosterFilters["status"] })
          }
        >
          <option value="all">All statuses</option>
          <option value="active">Approved or attended</option>
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="attended">Attended</option>
          {project.waiver_required && (
            <option value="missing">Missing waiver</option>
          )}
          <option value="rejected">Rejected</option>
          <option value="cancelled">Cancelled</option>
        </NativeSelect>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <p
            className="text-muted-foreground scroll-mt-28 text-sm tabular-nums"
            ref={heading}
            tabIndex={-1}
            role="status"
          >
            {matched.length} of {signups.length} signups
            {pages > 1 ? " · Page " + (page + 1) + " of " + pages : ""}
          </p>
          {filtered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => update(initialRosterFilters)}
            >
              Clear filters
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            className="lg:hidden"
            onClick={toggleSort}
          >
            {filters.sort === "asc" ? "Pending first" : "Cancelled first"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setContact(true)}
            disabled={!hydrated || busy || !matched.length}
          >
            <Mail aria-hidden="true" />
            Contact volunteers
          </Button>
        </div>
      </div>
      {visible.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <UserRoundSearch aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>
              {signups.length ? "No matching signups" : "No signups yet"}
            </EmptyTitle>
            <EmptyDescription>
              {signups.length
                ? "Try another name or clear your filters."
                : "Volunteer names and shift details will appear here when people sign up."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        visible.map((group) => (
          <section
            key={group.id}
            className="grid grid-cols-[minmax(0,1fr)] gap-2"
          >
            <h2 className="text-sm font-medium wrap-anywhere">
              {group.label}{" "}
              <span className="text-muted-foreground font-normal tabular-nums">
                ({group.total})
              </span>
            </h2>
            {renderTable(group.rows, filters.sort, toggleSort, group.label)}
          </section>
        ))
      )}
      {pages > 1 && (
        <nav
          aria-label="Signup pages"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate(page - 1)}
            disabled={!page}
          >
            <ArrowLeft aria-hidden="true" />
            Previous
          </Button>
          <span className="text-muted-foreground text-sm tabular-nums">
            {page + 1} / {pages}
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate(page + 1)}
            disabled={page === pages - 1}
          >
            Next
            <ArrowRight aria-hidden="true" />
          </Button>
        </nav>
      )}
    </section>
  );
}
