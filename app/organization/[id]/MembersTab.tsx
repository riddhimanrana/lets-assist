"use client";
import { safeConsole } from "@/lib/safe-console";

import { useMemo, useState } from "react";
import { EyeOff } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { DownloadIcon, useAnimatedIcon } from "@/components/icons/animated";
import { SectionHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  type SortingState,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@/lib/table/legacy";

import MemberDetailsDialog from "./MemberDetailsDialog";
import { MembersTable } from "./MembersTable";
import { MembersToolbar } from "./MembersToolbar";
import { RemoveMemberDialog } from "./RemoveMemberDialog";
import { buildMemberColumns } from "./members-columns";
import { downloadMemberHoursCsv } from "./members-export";
import { filterMembers } from "./members-shared";
import type {
  MemberDirectoryMap,
  MemberHoursMap,
  MemberHoursPeriod,
  MemberRoleFilter,
  MemberStatusFilter,
  OrganizationMember,
} from "./members-shared";
import { useMemberActions } from "./use-member-actions";
import {
  useMemberDirectory,
  useMemberHours,
  type DemoDetails,
} from "./use-member-hours";

interface MembersTabProps {
  members: OrganizationMember[];
  userRole: string | null;
  organizationId: string;
  currentUserId: string | undefined;
  canViewMembers?: boolean;
  /**
   * True when the organization hides its member list from the public. Members
   * then see a note explaining that only they can see this list.
   */
  membersHiddenFromPublic?: boolean;
  demoMemberHours?: MemberHoursMap;
  demoMemberDetails?: DemoDetails;
}

const EMPTY_HOURS: MemberHoursMap = {};
const EMPTY_DIRECTORY: MemberDirectoryMap = {};

// Never retain staff-only results, open dialogs or filters across viewers or organizations.
export default function MembersTab(props: MembersTabProps) {
  return (
    <MemberRoster
      key={JSON.stringify([
        props.organizationId,
        props.currentUserId,
        props.userRole,
      ])}
      {...props}
    />
  );
}

function MemberRoster({
  members,
  userRole,
  organizationId,
  currentUserId,
  canViewMembers = true,
  membersHiddenFromPublic = false,
  demoMemberHours,
  demoMemberDetails,
}: MembersTabProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState<MemberRoleFilter>("all");
  const [statusFilter, setStatusFilter] = useState<MemberStatusFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedMember = selectedId
    ? members.find((member) => member.id === selectedId)
    : null;
  const [isExporting, setIsExporting] = useState(false);
  const exportIcon = useAnimatedIcon();
  const [dateRange, setDateRange] = useState<MemberHoursPeriod>(undefined);

  const isAdmin = userRole === "admin";
  const canViewHours = userRole === "admin" || userRole === "staff";
  // Demo previews have no real membership rows to look up.
  const showDirectory = canViewHours && !demoMemberHours;
  const showVisibilityNote =
    !!userRole && (membersHiddenFromPublic || !canViewMembers);

  const hours = useMemberHours({
    organizationId,
    enabled: canViewHours,
    dateRange,
    demoMemberHours,
    demoMemberDetails,
  });
  const memberHours = hours.data ?? EMPTY_HOURS;
  const directoryRead = useMemberDirectory(organizationId, showDirectory);
  const directory = directoryRead.data ?? EMPTY_DIRECTORY;
  const {
    processingMember,
    removingMember,
    setRemovingMember,
    handleUpdateRole,
    handleRemoveConfirm,
  } = useMemberActions({ organizationId, currentUserId });

  const visibleMembers = useMemo(
    () =>
      filterMembers(members, globalFilter, roleFilter, statusFilter, directory),
    [members, globalFilter, roleFilter, statusFilter, directory],
  );

  const columns = useMemo(
    () =>
      buildMemberColumns({
        viewerRole: demoMemberHours ? null : userRole,
        currentUserId,
        canViewHours,
        showDirectory,
        memberHours,
        loadingHours: hours.loading,
        hoursUnavailable: hours.failed,
        directory,
        loadingDirectory: directoryRead.loading,
        processingMember,
        onViewHours: (member) => setSelectedId(member.id),
        onUpdateRole: handleUpdateRole,
        onRemove: setRemovingMember,
      }),
    // The handlers only close over stable setters and the ids listed here.
    [
      userRole,
      currentUserId,
      canViewHours,
      showDirectory,
      memberHours,
      hours.loading,
      hours.failed,
      demoMemberHours,
      directory,
      directoryRead.loading,
      processingMember,
      organizationId,
    ],
  );

  // The table caches each accessor on its row. Refresh those rows when a
  // different period finishes loading under an existing hours or events sort.
  const hoursForSort = sorting.some(
    ({ id }) => id === "hours" || id === "events",
  )
    ? memberHours
    : null;
  const tableRows = useMemo(
    () => (hoursForSort ? visibleMembers.slice() : visibleMembers),
    [hoursForSort, visibleMembers],
  );
  const table = useReactTable({
    data: tableRows,
    columns,
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    state: { sorting },
  });

  const canExport = Boolean(
    hours.data &&
    visibleMembers.length &&
    (!showDirectory ||
      directoryRead.data ||
      (!globalFilter.trim() && statusFilter === "all")),
  );
  const handleExportCSV = () => {
    if (!canExport) return;
    setIsExporting(true);
    try {
      // Export what the current search and filters show.
      downloadMemberHoursCsv({
        members: table.getSortedRowModel().rows.map((row) => row.original),
        memberHours,
        dateRange,
      });
      toast.success("Member hours download started");
    } catch (error) {
      safeConsole.error("Error exporting member hours:", error);
      toast.error("Failed to export member hours");
    } finally {
      setIsExporting(false);
    }
  };

  const hasFilters =
    globalFilter !== "" || roleFilter !== "all" || statusFilter !== "all";
  const clearFilters = () => {
    setGlobalFilter("");
    setRoleFilter("all");
    setStatusFilter("all");
  };

  return (
    <div className="flex flex-col gap-6">
      {showVisibilityNote && (
        <Alert variant="info">
          <EyeOff />
          <AlertTitle>Only members can see this list</AlertTitle>
          <AlertDescription>
            This organization hides its member list from the public. Visitors
            who are not members cannot view it.
          </AlertDescription>
        </Alert>
      )}

      <SectionHeader
        title="Members"
        description={`${members.length} member${members.length === 1 ? "" : "s"} in this organization`}
        actions={
          isAdmin && !demoMemberHours ? (
            <Button
              variant="outline"
              nativeButton={false}
              render={
                <Link
                  href={`/organization/${organizationId}/settings?section=members`}
                />
              }
              {...exportIcon.triggerProps}
            >
              <DownloadIcon
                ref={exportIcon.ref}
                size={16}
                data-icon="inline-start"
                aria-hidden="true"
              />
              Export members
            </Button>
          ) : undefined
        }
      />

      <MembersToolbar
        search={globalFilter}
        onSearchChange={setGlobalFilter}
        roleFilter={roleFilter}
        onRoleFilterChange={setRoleFilter}
        showStatusFilter={showDirectory}
        directoryReady={!!directoryRead.data}
        onClearFilters={
          hasFilters && visibleMembers.length > 0 ? clearFilters : undefined
        }
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        showHoursControls={canViewHours}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        isExporting={isExporting}
        canExport={canExport}
        onExportHours={handleExportCSV}
      />

      {directoryRead.failed && (
        <Alert variant="warning">
          <AlertTitle>
            Member contact and activity details are unavailable
          </AlertTitle>
          <AlertDescription>
            Email search and status filters need the member directory.
            <Button variant="outline" size="sm" onClick={directoryRead.retry}>
              Retry directory
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {hours.failed && (
        <Alert variant="warning">
          <AlertTitle>Could not load hours for this period</AlertTitle>
          <AlertDescription>
            Export will be available when the hours load.
            <Button variant="outline" size="sm" onClick={hours.retry}>
              Retry hours
            </Button>
          </AlertDescription>
        </Alert>
      )}

      <MembersTable
        table={table}
        hasFilters={hasFilters}
        searchingDirectory={directoryRead.loading && !!globalFilter.trim()}
        onClearFilters={clearFilters}
      />

      <RemoveMemberDialog
        member={removingMember}
        processing={!!removingMember && processingMember === removingMember.id}
        onCancel={() => setRemovingMember(null)}
        onConfirm={handleRemoveConfirm}
      />

      {canViewHours && selectedMember && (
        <MemberDetailsDialog
          key={selectedMember.id}
          isOpen
          onClose={() => setSelectedId(null)}
          member={selectedMember}
          organizationId={organizationId}
          initialDateRange={dateRange}
          demoMemberDetails={demoMemberDetails}
        />
      )}
    </div>
  );
}
