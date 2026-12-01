import type { CSSProperties } from "react";
import Image from "next/image";
import { QrCode, ScanText } from "lucide-react";

import { Badge } from "@/components/ui/badge";

// Paper stays white with dark ink under both themes, as the real print
// preview does. The values mirror the ink variables in
// app/projects/[id]/attendance-sheet/print.css; the pen colour is ours.
const paperInk = {
  "--sheet-paper": "#fff",
  "--sheet-ink": "#111",
  "--sheet-rule": "#2b2b2b",
  "--sheet-soft": "#5c5c5c",
  "--sheet-zebra": "#f3f3f3",
  "--sheet-accent": "#16a34a",
  "--sheet-pen": "#1e3a8a",
} as CSSProperties;

// Made-up people. `tilt` keeps the handwriting from sitting on one baseline.
const sheetLines = [
  { name: "Alder, Robin", timeIn: "9:02", timeOut: "12:00", tilt: "" },
  { name: "Birch, Sam", timeIn: "8:55", timeOut: "11:40", tilt: "-rotate-2" },
  { name: "Brook, Jordan", timeIn: "9:10", timeOut: "1150", tilt: "" },
  { name: "Finch, Alex", timeIn: "9:00", timeOut: "12:05", tilt: "rotate-1" },
  { name: "Vale, Morgan", timeIn: "", timeOut: "", tilt: "" },
  // Blank sign-in lines for walk-ins, as a sheet can print after the names.
  { name: "", timeIn: "", timeOut: "", tilt: "" },
  { name: "", timeIn: "", timeOut: "", tilt: "" },
  { name: "", timeIn: "", timeOut: "", tilt: "" },
];

// The same lines after the photo is read, in the words the review screen uses.
const reviewLines = [
  {
    line: 1,
    name: "Alder, Robin",
    times: "9:02 AM – 12:00 PM",
    issue: null,
  },
  {
    line: 2,
    name: "Birch, Sam",
    times: "8:55 AM – 11:40 AM",
    issue: null,
  },
  {
    line: 3,
    name: "Brook, Jordan",
    times: "9:10 AM – 11:50 AM?",
    issue: "Time out was hard to read",
  },
];

const sheetCell = "flex h-7 items-center px-1.5";
const sheetNumber = `${sheetCell} justify-center px-0 text-(--sheet-soft) tabular-nums`;

/**
 * A printed sign-in sheet with handwritten times, and the review list the
 * photo turns into. Side by side when its container is wide, stacked when it
 * is narrow. Static markup: the caller supplies the text alternative.
 */
export function PaperAttendancePreview() {
  return (
    <div className="@container h-full overflow-hidden rounded-2xl border bg-background">
      <div className="flex h-full flex-col @xl:flex-row">
        <div className="h-56 flex-none overflow-hidden bg-muted lg:h-57 px-4 pt-4 @xl:h-auto @xl:w-1/2 @xl:flex-1 @xl:px-6 @xl:pt-6">
          <div
            style={paperInk}
            className="mx-auto max-w-sm rounded-t-sm border border-b-0 bg-(--sheet-paper) px-3 pt-3 pb-3 text-xs leading-tight text-(--sheet-ink)"
          >
            <div className="flex items-start justify-between gap-3 border-b-2 border-(--sheet-accent) pb-2">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-semibold">
                  <Image
                    src="/logo.png"
                    alt=""
                    width={14}
                    height={14}
                    className="size-3.5"
                  />
                  <span>Let&apos;s Assist</span>
                </p>
                <p className="mt-1.5 truncate text-sm font-bold leading-tight">
                  Riverside Park Cleanup
                </p>
                <p className="mt-0.5 truncate text-(--sheet-soft) tabular-nums">
                  9:00 AM – 12:00 PM
                </p>
              </div>
              <div className="flex-none text-center">
                <QrCode className="mx-auto size-10" strokeWidth={1.75} />
                <p className="mt-0.5 font-mono font-semibold whitespace-nowrap">
                  Sheet 7KQ4-M2XD
                </p>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-[1.25rem_minmax(0,1fr)_4rem_4rem] gap-px border border-(--sheet-rule) bg-(--sheet-rule)">
              {["#", "Name", "Time in", "Time out"].map((heading) => (
                <div
                  key={heading}
                  className={`${sheetCell} bg-(--sheet-zebra) font-semibold ${heading === "#" ? "justify-center px-0" : ""}`}
                >
                  {heading}
                </div>
              ))}
              {sheetLines.map((line, index) => {
                const fill =
                  index % 2 === 1 ? "bg-(--sheet-zebra)" : "bg-(--sheet-paper)";
                const written = `font-cheese-milky inline-block text-base leading-none whitespace-nowrap text-(--sheet-pen) ${line.tilt}`;
                return (
                  <div key={index} className="contents">
                    <div className={`${sheetNumber} ${fill}`}>{index + 1}</div>
                    <div className={`${sheetCell} ${fill}`}>
                      <span className="truncate font-semibold">
                        {line.name}
                      </span>
                    </div>
                    <div className={`${sheetCell} ${fill}`}>
                      <span className={written}>{line.timeIn}</span>
                    </div>
                    <div className={`${sheetCell} ${fill}`}>
                      <span className={written}>{line.timeOut}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-1 flex-col border-t @xl:w-1/2 @xl:border-t-0 @xl:border-l">
          <p className="flex items-center gap-2 px-4 pt-3 pb-1 text-xs text-muted-foreground">
            <ScanText className="size-4" />
            Read from your photo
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
                    {row.issue ?? row.times}
                  </p>
                </div>
                <Badge variant={row.issue ? "warning" : "info"}>
                  {row.issue ? "Needs a look" : "Looks right"}
                </Badge>
              </div>
            ))}
          </div>
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            Confirm the 2 lines that look right together.
          </p>
        </div>
      </div>
    </div>
  );
}
