"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";

import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { drawPaperPhotoPreview } from "@/components/projects/paper-signup/useImageDownscale";

export interface PendingPhoto {
  key: string;
  file: File;
}

function PaperPhotoPreview({ file, label }: { file: File; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [previewError, setPreviewError] = useState(false);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    void drawPaperPhotoPreview(file, canvas, controller.signal).catch(() => {
      if (!controller.signal.aborted) setPreviewError(true);
    });
    return () => controller.abort();
  }, [file]);

  if (previewError) {
    return (
      <p className="grid size-full place-content-center rounded-md border p-2 text-center text-sm text-muted-foreground">
        Preview unavailable
      </p>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      className="size-full rounded-md border object-contain"
    />
  );
}

/**
 * The photos waiting to be scanned. When there are more than one scan holds,
 * each group is labelled so the organizer knows how the pages will be split.
 */
export function CapturePhotoGrid({
  photos,
  busy,
  roundSize,
  onRemove,
}: {
  photos: PendingPhoto[];
  busy: boolean;
  roundSize: number;
  onRemove: (key: string) => void;
}) {
  const rounds = Math.ceil(photos.length / roundSize);
  return (
    <div className="grid gap-3">
      {rounds > 1 && (
        <p className="text-muted-foreground text-sm">
          {photos.length} pages will be read as {rounds} scans of up to{" "}
          {roundSize} pages. You review each scan in turn.
        </p>
      )}
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {photos.map((photo, index) => (
          <li key={photo.key} className="relative">
            <AspectRatio ratio={3 / 4}>
              <PaperPhotoPreview
                file={photo.file}
                label={`Sheet page ${index + 1}`}
              />
            </AspectRatio>
            <Badge
              variant="secondary"
              className="absolute top-1 left-1 px-1.5 py-0 text-xs"
            >
              {index + 1}
            </Badge>
            {!busy && (
              <Button
                type="button"
                size="icon"
                variant="secondary"
                aria-label={`Remove page ${index + 1}`}
                onClick={() => onRemove(photo.key)}
                className="text-destructive absolute top-1 right-1"
              >
                <Trash2 aria-hidden="true" />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
