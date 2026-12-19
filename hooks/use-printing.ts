"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

// Make all matching records available to both the browser shortcut and our
// button, then unmount the print-only copy along with its styles.
export function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return printing;
}
