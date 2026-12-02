import Image from "next/image";
import { ScanText } from "lucide-react";

import { Badge } from "@/components/ui/badge";

// What the review screen shows after the photo above is read. The names and
// times match the handwriting in the photo; the people are made up.
const reviewLines = [
  {
    line: 1,
    name: "Alder, Robin",
    detail: "9:02 AM – 12:00 PM",
    status: "Looks right",
    variant: "info",
  },
  {
    line: 3,
    name: "Brook, Jordan",
    detail: "Time out written as “1150”",
    status: "Needs a look",
    variant: "warning",
  },
  {
    line: 6,
    name: "Kim, Dana",
    detail: "Walk-in · 9:15 AM – 11:30 AM",
    status: "Looks right",
    variant: "info",
  },
] as const;

/**
 * A phone photo of a filled-in sign-in sheet, and the lines Let's Assist read
 * from it. Static: the caller supplies the text alternative.
 */
export function PaperAttendancePreview() {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border bg-background">
      <div className="relative h-52 flex-none bg-muted sm:h-60 md:h-56 lg:h-52">
        <Image
          src="/images/landing/paper-sign-in-sheet.jpg"
          alt=""
          fill
          sizes="(min-width: 1024px) 360px, (min-width: 768px) 90vw, 100vw"
          className="object-cover object-[50%_45%]"
        />
      </div>

      <div className="flex flex-1 flex-col border-t">
        <p className="flex items-center gap-2 px-4 pt-3 pb-1 text-xs text-muted-foreground">
          <ScanText className="size-4" />
          Let&apos;s Assist read 5 lines from this photo
        </p>
        <div className="flex flex-1 flex-col divide-y">
          {reviewLines.map((row) => (
            <div
              key={row.line}
              className="flex flex-1 items-center justify-between gap-3 px-4 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  <span className="mr-1.5 font-normal text-muted-foreground tabular-nums">
                    {row.line}
                  </span>
                  {row.name}
                </p>
                <p className="truncate text-xs text-muted-foreground tabular-nums">
                  {row.detail}
                </p>
              </div>
              <Badge variant={row.variant}>{row.status}</Badge>
            </div>
          ))}
        </div>
        <p className="border-t px-4 py-3 text-xs text-muted-foreground">
          4 lines look right. Check the other one, then confirm.
        </p>
      </div>
    </div>
  );
}
