import { Skeleton } from "@/components/ui/skeleton";

// Mirrors the dashboard frame so content settles in place instead of jumping.
export default function Loading() {
  return (
    <div className="mx-auto max-w-[1200px] space-y-5 px-4 py-6 sm:px-7 sm:py-8 xl:px-10" role="status" aria-busy="true">
      <span className="sr-only">Chargement… / Loading…</span>
      <div className="space-y-3 pb-1">
        <Skeleton className="h-9 w-64 max-w-[70%]" />
        <Skeleton className="h-5 w-96 max-w-[85%]" />
      </div>
      <div className="grid gap-5 md:grid-cols-[minmax(0,1.44fr)_minmax(0,1fr)]">
        <Skeleton className="h-[260px] rounded-2xl sm:h-[292px]" />
        <Skeleton className="h-[260px] rounded-2xl sm:h-[292px]" />
        <Skeleton className="h-52 rounded-2xl" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
    </div>
  );
}
