"use client";

import dynamic from "next/dynamic";

export const LazyWaiverBuilder = dynamic(
  () =>
    import("./WaiverBuilderDialog").then(
      (module) => module.WaiverBuilderDialog,
    ),
  { ssr: false, loading: () => <p role="status">Loading waiver editor…</p> },
);
