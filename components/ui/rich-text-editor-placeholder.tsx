export function EditorPlaceholder() {
  return (
    <div
      role="status"
      className="h-[174px] rounded-md border border-input bg-muted/10 motion-safe:animate-pulse"
    >
      <span className="sr-only">Loading editor…</span>
    </div>
  );
}
