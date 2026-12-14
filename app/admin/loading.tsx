import { AdminPage } from "./components/AdminPage";
import { Skeleton } from "@/components/ui/skeleton";

export default function AdminLoading() {
  return (
    <AdminPage>
      <span className="sr-only" role="status">
        Loading admin console
      </span>
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-24 w-full" />
      <div className="grid gap-4 xl:grid-cols-2">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    </AdminPage>
  );
}
