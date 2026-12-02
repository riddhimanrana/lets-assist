import { Badge } from "@/components/ui/badge";

// Made-up people. Each one gets the session's scheduled time, which is the
// whole point of this method, so the rows are deliberately identical.
const signedUp = ["Alder, Robin", "Birch, Sam", "Brook, Jordan", "Finch, Alex"];

/**
 * A session whose signed-up volunteers are all credited the scheduled time.
 * Static markup: the caller supplies the text alternative.
 */
export function AutomaticAttendancePreview() {
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-2xl border bg-background">
      <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">Riverside Park Cleanup</p>
          <p className="truncate text-xs text-muted-foreground tabular-nums">
            Morning shift · 9:00 AM – 12:00 PM
          </p>
        </div>
        <Badge variant="outline">Automatic</Badge>
      </div>
      <div className="flex flex-1 flex-col divide-y">
        {signedUp.map((name) => (
          <div
            key={name}
            className="flex flex-1 items-center justify-between gap-3 px-4 py-2.5"
          >
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{name}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                9:00 AM – 12:00 PM
              </p>
            </div>
            <p className="text-sm font-medium tabular-nums">3h</p>
          </div>
        ))}
      </div>
      <p className="border-t px-4 py-3 text-xs text-muted-foreground tabular-nums">
        4 signed up · 12h credited
      </p>
    </div>
  );
}
