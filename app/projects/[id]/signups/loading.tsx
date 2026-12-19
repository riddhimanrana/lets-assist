import { Skeleton } from "@/components/ui/skeleton";

export default function LoadingSignups() {
  return (
    <div aria-busy="true" className="mx-auto grid max-w-6xl gap-4 px-4 py-6">
      <span role="status" className="sr-only">
        Loading signups…
      </span>
      <Skeleton className="h-9 w-2/3 max-w-md" />
      <Skeleton className="h-20" />
      <Skeleton className="h-52" />
    </div>
  );
}
