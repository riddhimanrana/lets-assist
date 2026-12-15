"use client";

import dynamic from "next/dynamic";
import { EditorPlaceholder } from "./rich-text-editor-placeholder";

// The plugin registry and project routes share this entry point. Only mount
// the editing engine when a composer is actually present.
export const RichTextEditor = dynamic(
  () => import("./rich-text-editor-content").then((mod) => mod.RichTextEditor),
  { ssr: false, loading: EditorPlaceholder },
);
