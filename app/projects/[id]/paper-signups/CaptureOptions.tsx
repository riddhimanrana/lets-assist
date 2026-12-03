import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";

export function CaptureOptions({
  allowCollect,
  collectPages,
  setCollectPages,
  disabled,
  hasPhotos,
  onBack,
  onManual,
}: {
  allowCollect: boolean;
  collectPages: boolean;
  setCollectPages: (value: boolean) => void;
  disabled: boolean;
  hasPhotos: boolean;
  onBack?: () => void;
  onManual?: () => void;
}) {
  if (!allowCollect && !onBack && !onManual) return null;
  return (
    <details className="text-sm">
      <summary className="cursor-pointer rounded text-muted-foreground">
        More options
      </summary>
      <div className="mt-3 grid justify-items-start gap-2">
        {allowCollect && (
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={collectPages}
              disabled={disabled || hasPhotos}
              onChange={(event) => setCollectPages(event.target.checked)}
            />
            Collect pages before scanning
          </label>
        )}
        {onBack && (
          <Button variant="ghost" onClick={onBack} disabled={disabled}>
            <ArrowLeft data-icon="inline-start" aria-hidden="true" />
            Change session
          </Button>
        )}
        {onManual && (
          <Button variant="ghost" onClick={onManual} disabled={disabled}>
            Add attendance manually
          </Button>
        )}
      </div>
    </details>
  );
}
