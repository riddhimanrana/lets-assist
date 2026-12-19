import Link from "next/link";
import {
  ArrowUpRight,
  Blocks,
  CalendarDays,
  Mail,
  UserPlus,
} from "lucide-react";

const tools = [
  {
    label: "Invite teammates",
    path: "settings?section=invitations",
    icon: UserPlus,
  },
  { label: "Email volunteers", path: "outreach", icon: Mail },
  {
    label: "Calendar and Sheets",
    path: "settings?section=integrations",
    icon: CalendarDays,
  },
  { label: "Manage plugins", path: "settings?section=plugins", icon: Blocks },
];

export function OrganizerShortcuts({ slug }: { slug: string }) {
  return (
    <nav className="grid gap-1 border-t pt-4" aria-label="Organizer tools">
      <h3 className="mb-1 text-sm font-semibold">Organizer tools</h3>
      {tools.map(({ label, path, icon: Icon }) => (
        <Link
          key={path}
          href={`/organization/${encodeURIComponent(slug)}/${path}`}
          prefetch={false}
          className="hover:bg-muted focus-visible:ring-ring -mx-2 flex min-h-11 items-center gap-2.5 rounded-md px-2 py-2 text-sm font-medium outline-none focus-visible:ring-2"
        >
          <Icon
            className="text-muted-foreground size-4 shrink-0"
            aria-hidden="true"
          />
          {label}
          <ArrowUpRight
            className="text-muted-foreground ml-auto size-4 shrink-0"
            aria-hidden="true"
          />
        </Link>
      ))}
    </nav>
  );
}
