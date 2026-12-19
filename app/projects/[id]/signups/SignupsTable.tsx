"use client";

import Link from "next/link";
import {
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  FileText,
  MoreVertical,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { OrganizerSignup } from "./signups-format";

export type SignupSortDirection = "asc" | "desc";

const STATUS_BADGE: Record<
  OrganizerSignup["status"],
  {
    label: string;
    variant: "success" | "warning" | "destructive" | "info" | "neutral";
  }
> = {
  approved: { label: "Approved", variant: "success" },
  pending: { label: "Pending", variant: "warning" },
  rejected: { label: "Rejected", variant: "destructive" },
  attended: { label: "Attended", variant: "info" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

/** One slot's signups. Row actions sit on the right edge, always in one place. */
export function SignupsTable({
  signups,
  disabled = false,
  showComments,
  showWaiver,
  statusSort,
  onToggleStatusSort,
  processing,
  unrejecting,
  waiverDownloads,
  onReject,
  onUnreject,
  onViewResponses,
  onViewWaiver,
  onDownloadWaiver,
}: {
  signups: OrganizerSignup[];
  disabled?: boolean;
  showComments: boolean;
  showWaiver: boolean;
  statusSort: SignupSortDirection;
  onToggleStatusSort: () => void;
  processing: Record<string, boolean>;
  unrejecting: Record<string, boolean>;
  waiverDownloads: Record<string, boolean>;
  onReject: (signupId: string) => void;
  onUnreject: (signupId: string) => void;
  onViewResponses: (signup: OrganizerSignup) => void;
  onViewWaiver: (signup: OrganizerSignup) => void;
  onDownloadWaiver: (signupId: string) => void;
}) {
  const SortIcon = statusSort === "asc" ? ChevronUp : ChevronDown;

  return (
    <div className="rounded-lg border">
      <Table aria-label="Volunteer signups" className="max-lg:block">
        <TableHeader className="max-lg:sr-only">
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Contact</TableHead>
            {showComments && <TableHead>Comment</TableHead>}
            {showWaiver && <TableHead>Waiver</TableHead>}
            <TableHead
              aria-sort={statusSort === "asc" ? "ascending" : "descending"}
            >
              <Button
                variant="ghost"
                className="-ml-2.5"
                onClick={onToggleStatusSort}
              >
                Status
                <SortIcon data-icon="inline-end" aria-hidden="true" />
              </Button>
            </TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className="max-lg:block">
          {signups.map((signup) => {
            const isRegistered = !!signup.user_id;
            const name = isRegistered
              ? signup.profile?.full_name
              : signup.anonymous_signup?.name;
            const email = isRegistered
              ? signup.profile?.email
              : signup.anonymous_signup?.email;
            const phone = isRegistered
              ? signup.profile?.phone
              : signup.anonymous_signup?.phone_number;
            const username = isRegistered ? signup.profile?.username : null;
            const waiverSignature = Array.isArray(signup.waiver_signature)
              ? signup.waiver_signature[0]
              : signup.waiver_signature;
            const multiSignerCount =
              waiverSignature?.signature_summary?.signerCount ??
              waiverSignature?.signature_payload?.signers?.length ??
              0;
            const status = STATUS_BADGE[signup.status];

            return (
              <TableRow
                key={signup.id}
                className="max-lg:grid max-lg:grid-cols-[minmax(0,1fr)_auto] max-lg:gap-x-2 max-lg:px-3 max-lg:py-2 max-lg:[&>td]:block max-lg:[&>td]:p-1 max-lg:[&>td]:whitespace-normal"
              >
                <TableCell className="font-medium whitespace-normal wrap-anywhere">
                  {name || "Volunteer"}
                </TableCell>
                <TableCell className="text-xs max-lg:col-start-1 max-lg:row-start-2">
                  {username ? (
                    <Link
                      href={`/profile/${encodeURIComponent(username)}`}
                      prefetch={false}
                      className="underline-offset-4 hover:underline"
                    >
                      View profile
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">
                      {isRegistered ? "Registered" : "Guest"}
                    </span>
                  )}
                </TableCell>
                <TableCell className="max-lg:col-span-2 wrap-anywhere whitespace-normal lg:max-w-56">
                  <div>{email || "No email"}</div>
                  {phone && (
                    <div className="text-muted-foreground text-sm">
                      {phone.replace(/(\d{3})(\d{3})(\d{4})/, "$1-$2-$3") ||
                        "No phone"}
                    </div>
                  )}
                </TableCell>
                {showComments && (
                  <TableCell className="text-muted-foreground lg:max-w-50 text-sm max-lg:col-span-2">
                    {signup.volunteer_comment ? (
                      <div className="max-h-24 overflow-y-auto text-wrap wrap-anywhere whitespace-pre-wrap">
                        {signup.volunteer_comment}
                      </div>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                )}
                {showWaiver && (
                  <TableCell className="max-lg:col-span-2">
                    <span className="text-muted-foreground lg:hidden">
                      Waiver{" "}
                    </span>
                    {waiverSignature ? (
                      <div className="flex items-center gap-1">
                        <Badge variant="success">
                          Signed
                          {multiSignerCount > 1 && ` (${multiSignerCount})`}
                        </Badge>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button variant="ghost" size="icon">
                                <span className="sr-only">
                                  Waiver actions for {name || "volunteer"}
                                </span>
                                <MoreVertical aria-hidden="true" />
                              </Button>
                            }
                          />
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              onClick={() => onViewWaiver(signup)}
                            >
                              <Eye aria-hidden="true" />
                              View waiver
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => onDownloadWaiver(signup.id)}
                            >
                              {waiverSignature?.id &&
                              waiverDownloads[waiverSignature.id] ? (
                                <Spinner />
                              ) : (
                                <Download aria-hidden="true" />
                              )}
                              Download waiver
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    ) : (
                      <Badge variant="warning">Missing</Badge>
                    )}
                  </TableCell>
                )}
                <TableCell className="max-lg:col-start-2 max-lg:row-start-1 max-lg:text-right">
                  <Badge variant={status.variant}>{status.label}</Badge>
                </TableCell>
                <TableCell className="max-lg:col-span-2 max-lg:empty:hidden">
                  <div className="flex flex-wrap justify-end gap-1">
                    {signup.response_data && (
                      <Button
                        variant="ghost"
                        onClick={() => onViewResponses(signup)}
                      >
                        <FileText data-icon="inline-start" aria-hidden="true" />
                        Responses
                      </Button>
                    )}
                    {signup.status === "rejected" ? (
                      <Button
                        variant="outline"
                        onClick={() => onUnreject(signup.id)}
                        disabled={disabled || unrejecting[signup.id]}
                      >
                        {unrejecting[signup.id] ? (
                          <>
                            <Spinner data-icon="inline-start" />
                            Approving...
                          </>
                        ) : (
                          "Approve again"
                        )}
                      </Button>
                    ) : signup.status === "pending" ||
                      signup.status === "approved" ? (
                      <Button
                        variant="destructive-ghost"
                        onClick={() => onReject(signup.id)}
                        disabled={disabled || processing[signup.id]}
                      >
                        {processing[signup.id] ? (
                          <>
                            <Spinner data-icon="inline-start" />
                            Rejecting...
                          </>
                        ) : (
                          "Reject"
                        )}
                      </Button>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
