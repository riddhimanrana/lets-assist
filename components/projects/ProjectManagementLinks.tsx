import Link from "next/link";

export function ProjectManagementLinks({
  project,
}: {
  project: { id: string; title: string; verification_method?: string | null };
}) {
  const tools =
    project.verification_method === "signup-only"
      ? ["Signups"]
      : ["Signups", "Attendance", "Hours"];
  return (
    <div
      role="group"
      aria-label={`Manage ${project.title}`}
      className="flex flex-wrap items-center gap-x-4 text-sm font-medium"
    >
      {tools.map((label) => (
        <Link
          key={label}
          href={`/projects/${project.id}/${label.toLowerCase()}`}
          prefetch={false}
          aria-label={`${label} for ${project.title}`}
          className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-h-10 items-center rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2"
        >
          {label}
        </Link>
      ))}
    </div>
  );
}
