"use client";

import { useState, useEffect } from "react";
type ProjectSearch = {
  organizationId: string;
  search: string;
  page: number;
  requiredOnly: boolean;
};
type SearchResult<T> = { projects: T[]; more: boolean } | { error: string };

export function useProjectSearch<T>(
  read: (options: ProjectSearch) => Promise<SearchResult<T>>,
  organizationId: string,
  search: string,
  page: number,
  requiredOnly = false,
) {
  const [result, setResult] = useState<SearchResult<T> | null>(null);
  useEffect(() => {
    let current = true;
    setResult(null);
    const timer = window.setTimeout(
      () => {
        read({ organizationId, search, page, requiredOnly })
          .then((value) => {
            if (current) setResult(value);
          })
          .catch(() => {
            if (current)
              setResult({ error: "Could not load organization projects." });
          });
      },
      search ? 250 : 0,
    );
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [read, organizationId, search, page, requiredOnly]);
  return result;
}
