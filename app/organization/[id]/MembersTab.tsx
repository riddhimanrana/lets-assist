"use client";
import { formatMemberCount } from "@/lib/organization/member-count";
import { safeConsole } from "@/lib/safe-console";

import { useMemo, useState } from "react";
import { EyeOff } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { DownloadIcon, useAnimatedIcon } from "@/components/icons/animated";
import { SectionHeader } from "@/components/layout/PageHeader";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  type SortingState,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@/lib/table/legacy";

import MemberDetailsDialog from "./MemberDetailsDialog";
import { MembersTable } from "./MembersTable";
import { MembersToolbar } from "./MembersToolbar";
import { MemberRoleDialog } from "./MemberRoleDialog";
import { RemoveMemberDialog } from "./RemoveMemberDialog";
import {
  buildMemberColumns,
  createMemberSearchFilter,
} from "./members-columns";
import { downloadMemberHoursCsv } from "./members-export";
import type {
  MemberHoursMap,
  MemberHoursPeriod,
  MemberRoleFilter,
  MemberStatusFilter,
  OrganizationMember,
} from "./members-shared";
import { useMemberActions } from "./use-member-actions";
import { useMemberDirectory, useMemberHours } from "./use-member-hours";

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
  demoMemberDetails?: Record<
    string,
    {
      events: Array<{
        id: string;
        projectTitle: string;
        eventDate: string;
        hours: number;
        isCertified: boolean;
        organizationName: string;
      }>;
      totalHours: number;
    }
  >;
}

export default function MembersTab({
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
  const [selectedMember, setSelectedMember] =
    useState<OrganizationMember | null>(null);
  const [isDetailsOpen, setIsDetailsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const exportIcon = useAnimatedIcon();
  const [dateRange, setDateRange] = useState<MemberHoursPeriod>(undefined);

  const isAdmin = userRole === "admin" && !demoMemberHours;
  const canViewHours = userRole === "admin" || userRole === "staff";
  // Demo previews have no real membership rows to look up.
  const showDirectory = canViewHours && !demoMemberHours;
  const showVisibilityNote =
    !!userRole && (membersHiddenFromPublic || !canViewMembers);

  const { memberHours, loadingHours, hoursFailed, retryHours } = useMemberHours(
    {
      organizationId,
      enabled: canViewHours,
      dateRange,
      demoMemberHours,
    },
  );
  const { directory, loadingDirectory, directoryFailed, retryDirectory } =
    useMemberDirectory({
      organizationId,
      enabled: showDirectory,
    });
  const {
    processingMember,
    removingMember,
    setRemovingMember,
    pendingRole,
    handleRoleConfirm,
    cancelRoleChange,
    handleUpdateRole,
    handleRemoveConfirm,
  } = useMemberActions({ organizationId, currentUserId });

  const handleViewDetails = (member: OrganizationMember) => {
    setSelectedMember(member);
    setIsDetailsOpen(true);
  };

  const visibleMembers = useMemo(
    () =>
      members.filter((member) => {
        if (roleFilter !== "all" && member.role !== roleFilter) return false;
        if (showDirectory && statusFilter !== "all") {
          return directory[member.id]?.status === statusFilter;
        }
        return true;
      }),
    [members, roleFilter, statusFilter, showDirectory, directory],
  );

  const columns = useMemo(
    () =>
      buildMemberColumns({
        viewerRole: demoMemberHours ? null : userRole,
        currentUserId,
        canViewHours,
        showDirectory,
        memberHours,
        loadingHours,
        hoursFailed,
        directory,
        loadingDirectory,
        processingMember,
        onViewHours: handleViewDetails,
        onUpdateRole: handleUpdateRole,
        onRemove: setRemovingMember,
      }),
    // The handlers only close over stable setters and the ids listed here.
    [
      userRole,
      demoMemberHours,
      currentUserId,
      canViewHours,
      showDirectory,
      memberHours,
      loadingHours,
      hoursFailed,
      directory,
      loadingDirectory,
      processingMember,
      organizationId,
    ],
  );

  const globalFilterFn = useMemo(
    () => createMemberSearchFilter(directory),
    [directory],
  );

  const table = useReactTable({
    data: visibleMembers,
    columns,
    onSortingChange: setSorting,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    state: { sorting, globalFilter },
  });

  const exportDisabled =
    !canViewHours ||
    !!demoMemberHours ||
    loadingHours ||
    hoursFailed ||
    loadingDirectory ||
    directoryFailed ||
    !table.getFilteredRowModel().rows.length;

  const handleExportCSV = () => {
    if (exportDisabled) return;
    setIsExporting(true);
    try {
      // Export what the current search and filters show.
      downloadMemberHoursCsv({
        members: table.getFilteredRowModel().rows.map((row) => row.original),
        memberHours,
        dateRange,
      });
      toast.success("Member hours exported successfully");
    } catch (error) {
      safeConsole.error("Error exporting member hours:", error);
      toast.error("Failed to export member hours");
    } finally {
      setIsExporting(false);
    }
  };

  const hasFilters =
    globalFilter !== "" || roleFilter !== "all" || statusFilter !== "all";

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="Members"
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {formatMemberCount(
              members.length,
              userRole ? "roster" : "directory",
            )}
            {!userRole && (
              <span>Only people who allow a public listing appear here.</span>
            )}
            {showVisibilityNote && (
              <span className="inline-flex items-center gap-1">
                <EyeOff className="size-3.5" aria-hidden="true" /> Only members
                can see this list
              </span>
            )}
          </span>
        }
        actions={
          isAdmin ? (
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
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        showHoursControls={canViewHours && !demoMemberHours}
        exportDisabled={exportDisabled}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        isExporting={isExporting}
        onExportHours={handleExportCSV}
      />

      {(directoryFailed || hoursFailed) && (
        <Alert variant="destructive">
          <AlertDescription>
            {directoryFailed && hoursFailed
              ? "Contact details and hours are unavailable."
              : directoryFailed
                ? "Contact details and member status are unavailable."
                : "Could not load hours for this period."}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (hoursFailed) retryHours();
                if (directoryFailed) retryDirectory();
              }}
            >
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {showDirectory &&
      (statusFilter !== "all" || globalFilter.trim()) &&
      (loadingDirectory || directoryFailed) ? (
        loadingDirectory ? (
          <p role="status">Loading member details…</p>
        ) : null
      ) : (
        <MembersTable
          table={table}
          publicDirectory={!userRole}
          hasFilters={hasFilters}
          onClearFilters={() => {
            setGlobalFilter("");
            setRoleFilter("all");
            setStatusFilter("all");
          }}
        />
      )}

      <MemberRoleDialog
        change={pendingRole}
        processing={!!processingMember}
        onCancel={cancelRoleChange}
        onConfirm={handleRoleConfirm}
      />
      <RemoveMemberDialog
        member={removingMember}
        processing={!!removingMember && processingMember === removingMember.id}
        onCancel={() => setRemovingMember(null)}
        onConfirm={handleRemoveConfirm}
      />

      <MemberDetailsDialog
        key={selectedMember?.id ?? "closed"}
        initialPeriod={dateRange}
        isOpen={isDetailsOpen}
        onClose={() => {
          setIsDetailsOpen(false);
          setSelectedMember(null);
        }}
        member={selectedMember}
        organizationId={organizationId}
        demoMemberDetails={
          demoMemberHours ? (demoMemberDetails ?? {}) : undefined
        }
      />
    </div>
  );
}
