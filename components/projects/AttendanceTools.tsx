import Link from "next/link";
import type { ReactNode } from "react";
import { PencilLine, Printer, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";

// Phones get the short labels so the row fits beside Export without wrapping
// three times; the hidden span is display:none, so each link keeps one name.
export function AttendanceTools({
  projectId,
  children,
}: {
  projectId: string;
  /** Extra page actions, such as Export, kept in the same row. */
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap gap-2" aria-label="Paper attendance tools">
      <Button
        variant="outline"
        size="sm"
        render={<Link href={`/projects/${projectId}/attendance-sheet`} />}
      >
        <Printer data-icon="inline-start" />
        <span className="sm:hidden">Print sheet</span>
        <span className="hidden sm:inline">Print attendance sheet</span>
      </Button>
      <Button
        variant="outline"
        size="sm"
        render={
          <Link href={`/projects/${projectId}/paper-signups?mode=scan`} />
        }
      >
        <ScanLine data-icon="inline-start" />
        <span className="sm:hidden">Scan sheets</span>
        <span className="hidden sm:inline">Scan completed sheets</span>
      </Button>
      <Button
        variant="outline"
        size="sm"
        render={
          <Link href={`/projects/${projectId}/paper-signups?mode=manual`} />
        }
      >
        <PencilLine data-icon="inline-start" />
        <span className="sm:hidden">Add manually</span>
        <span className="hidden sm:inline">Add attendance manually</span>
      </Button>
      {children}
    </div>
  );
}
