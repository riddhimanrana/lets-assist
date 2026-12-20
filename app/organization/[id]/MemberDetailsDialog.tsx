"use client";
import { safeConsole } from "@/lib/safe-console";

import { useState } from "react";
import { toast } from "sonner";

import { NoAvatar } from "@/components/shared/NoAvatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";

import { MemberDetailsBody } from "./MemberDetailsBody";
import { MemberRoleBadge } from "./MemberRoleBadge";
import { downloadMemberDetailsCsv } from "./member-details-export";
import {
  getMemberName,
  getMemberProfile,
  type MemberHoursPeriod,
  type OrganizationMember,
} from "./members-shared";
import { useMemberDetails, type DemoDetails } from "./use-member-hours";

interface MemberDetailsDialogProps {
  isOpen: boolean;
  onClose: () => void;
  member: OrganizationMember | null;
  organizationId: string;
  initialDateRange?: MemberHoursPeriod;
  demoMemberDetails?: DemoDetails;
}

/**
 * Member hours and event history. Opens as a side sheet on desktop and a
 * bottom drawer on phones.
 */
export default function MemberDetailsDialog({
  isOpen,
  onClose,
  member,
  organizationId,
  initialDateRange,
  demoMemberDetails,
}: MemberDetailsDialogProps) {
  const isMobile = useIsMobile();
  const [isExporting, setIsExporting] = useState(false);
  const [dateRange, setDateRange] =
    useState<MemberHoursPeriod>(initialDateRange);
  const details = useMemberDetails(
    organizationId,
    isOpen ? member?.user_id : undefined,
    dateRange,
    demoMemberDetails,
  );

  if (!member) return null;
  const { events, totalHours } = details.data ?? { events: [], totalHours: 0 };
  const profile = getMemberProfile(member);
  const memberName = getMemberName(member);

  const handleExportMemberData = () => {
    if (events.length === 0) {
      toast.error("No data to export");
      return;
    }

    setIsExporting(true);
    try {
      downloadMemberDetailsCsv({
        memberName,
        username: profile?.username || "",
        role: member.role,
        joinedAt: member.joined_at,
        events,
        totalHours,
        dateRange,
      });
      toast.success(`${memberName}'s volunteer data exported successfully`);
    } catch (exportError) {
      safeConsole.error("Error exporting member data:", exportError);
      toast.error("Failed to export member data");
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  const avatar = (
    <Avatar className="size-10 shrink-0">
      <AvatarImage
        src={profile?.avatar_url || undefined}
        alt={profile?.full_name || ""}
      />
      <AvatarFallback className="text-primary text-sm">
        <NoAvatar fullName={profile?.full_name || ""} />
      </AvatarFallback>
    </Avatar>
  );
  const meta = (
    <span className="flex flex-wrap items-center gap-2">
      {profile?.username ? <span>@{profile.username}</span> : null}
      <MemberRoleBadge role={member.role} />
    </span>
  );
  const body = (
    <MemberDetailsBody
      joinedAt={member.joined_at}
      events={events}
      totalHours={totalHours}
      loading={details.loading}
      error={
        details.failed ? "Could not load event details for this period." : null
      }
      onRetry={details.retry}
      demo={!!demoMemberDetails}
      dateRange={dateRange}
      onDateRangeChange={setDateRange}
      isExporting={isExporting}
      onExport={handleExportMemberData}
    />
  );

  if (isMobile) {
    return (
      <Drawer open={isOpen} onOpenChange={handleOpenChange}>
        <DrawerContent>
          <DrawerHeader className="flex-row items-center gap-3 border-b text-left">
            {avatar}
            <div className="grid min-w-0 gap-1">
              <DrawerTitle className="truncate text-lg font-semibold">
                {memberName}
              </DrawerTitle>
              <DrawerDescription asChild>
                <div>{meta}</div>
              </DrawerDescription>
            </div>
          </DrawerHeader>
          <div className="overflow-y-auto p-4">{body}</div>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Sheet open={isOpen} onOpenChange={handleOpenChange}>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="flex-row items-center gap-3 border-b pr-12">
          {avatar}
          <div className="grid min-w-0 gap-1">
            <SheetTitle className="truncate text-lg font-semibold">
              {memberName}
            </SheetTitle>
            <SheetDescription render={<div />}>{meta}</SheetDescription>
          </div>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4">{body}</div>
      </SheetContent>
    </Sheet>
  );
}
