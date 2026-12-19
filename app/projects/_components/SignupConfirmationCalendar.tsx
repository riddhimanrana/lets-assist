"use client";

import { Button } from "@/components/ui/button";
import { Download, Loader2 } from "lucide-react";
import Image from "next/image";

interface SignupConfirmationCalendarProps {
  calendarConnected: boolean;
  checkingConnection: boolean;
  connectedEmail: string | null;
  connectingCalendar: boolean;
  isLoading: boolean;
  onConnect: () => void;
  downloadDisabled?: boolean;
  onDownloadICal: () => void;
}

export function SignupConfirmationCalendar({
  calendarConnected,
  checkingConnection,
  connectedEmail,
  connectingCalendar,
  isLoading,
  onConnect,
  downloadDisabled = false,
  onDownloadICal,
}: SignupConfirmationCalendarProps) {
  return (
    <div className="space-y-3 border-t pt-3">
      <h4 className="text-text text-sm font-semibold">Add to calendar</h4>
      {checkingConnection ? (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Checking connection...
        </div>
      ) : calendarConnected ? (
        <div className="bg-success/10 border-success/80 flex max-w-md items-center justify-between gap-3 rounded-lg border p-3">
          <div className="flex items-center gap-3 overflow-hidden">
            <div className="bg-success/20 flex size-8 shrink-0 items-center justify-center rounded-full">
              <Image
                className="size-4"
                src="/resources/google-calendar-logo-2026.png"
                alt="Google Calendar"
                width={16}
                height={16}
              />
            </div>
            <div className="min-w-0">
              <div className="text-success truncate text-sm font-medium">
                Google Calendar Connected
              </div>
              {connectedEmail ? (
                <div className="text-success/80 truncate text-xs">
                  {connectedEmail}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : (
        <Button
          variant="outline"
          className="h-auto w-full max-w-md justify-start p-3"
          onClick={onConnect}
          disabled={isLoading || connectingCalendar}
        >
          <div className="flex w-full items-center gap-3">
            {connectingCalendar ? (
              <Loader2
                className="h-5 w-5 shrink-0 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <Image
                src="/resources/google-calendar-logo-2026.png"
                alt="Google Calendar"
                width={20}
                height={20}
                className="mr-1 h-5 w-5"
              />
            )}
            <div className="flex-1 text-left">
              <div className="text-sm font-medium">Connect Google Calendar</div>
              <div className="text-muted-foreground text-xs">
                Use your connected calendar for signups
              </div>
            </div>
          </div>
        </Button>
      )}
      <Button
        variant="outline"
        className="w-full"
        onClick={onDownloadICal}
        disabled={downloadDisabled || isLoading}
      >
        <Download data-icon="inline-start" aria-hidden="true" />
        Download calendar file
      </Button>
      <p className="text-muted-foreground text-xs">
        This adds a tentative event. Confirm your signup below to reserve a
        spot.
      </p>
    </div>
  );
}
