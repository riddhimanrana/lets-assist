"use client";

import { useState, useCallback } from "react";
import Cropper from "react-easy-crop";
import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";

interface ImageCropperProps {
  imageSrc: string;
  onCropComplete: (croppedImage: string) => void;
  onCancel: () => void;
  isUploading?: boolean;
  confirmLabel?: string;
}

const ImageCropper = ({
  imageSrc,
  onCropComplete: handleCropComplete,
  onCancel,
  isUploading = false,
  confirmLabel = "Crop and save",
}: ImageCropperProps) => {
  const [error, setError] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedAreaPixels, setCroppedAreaPixels] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const onCropChange = (crop: { x: number; y: number }) => {
    setCrop(crop);
  };

  const onZoomChange = (zoom: number | readonly number[]) => {
    setZoom(Array.isArray(zoom) ? zoom[0] : zoom);
  };

  const onCropComplete = useCallback(
    (
      croppedArea: { x: number; y: number; width: number; height: number },
      croppedAreaPixels: {
        x: number;
        y: number;
        width: number;
        height: number;
      },
    ) => {
      setCroppedAreaPixels(croppedAreaPixels);
    },
    [],
  );

  const createCroppedImage = async () => {
    if (!croppedAreaPixels || processing || isUploading) return;
    setProcessing(true);
    setError(false);
    try {
      const croppedImage = await getCroppedImg(imageSrc, croppedAreaPixels);
      if (croppedImage) handleCropComplete(croppedImage);
      else setError(true);
    } catch {
      setError(true);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md sm:p-2">
      <div className="relative mb-4 h-[min(42dvh,300px)] w-full">
        <Cropper
          image={imageSrc}
          onMediaLoaded={() => setError(false)}
          mediaProps={{ onError: () => setError(true) }}
          crop={crop}
          zoom={zoom}
          aspect={1}
          onCropChange={onCropChange}
          onZoomChange={setZoom}
          onCropComplete={onCropComplete}
          cropShape="round"
          showGrid={false}
        />
      </div>

      <div className="space-y-4">
        <div className="space-y-2">
          <label className="text-sm font-medium">Zoom</label>
          <Slider
            aria-label="Zoom"
            value={[zoom]}
            onValueChange={onZoomChange}
            min={1}
            max={3}
            step={0.01} // Smaller step value for smoother zoom
            className="w-full mt-2"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t read this image. Try another JPG, PNG or WebP.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={isUploading || processing}
            className="flex-1"
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={createCroppedImage}
            disabled={isUploading || processing || !croppedAreaPixels}
            className="flex-1"
          >
            {isUploading ? "Saving…" : processing ? "Cropping…" : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};

// Helper function to create cropped image
const createImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener("load", () => resolve(image));
    image.addEventListener("error", (error) => reject(error));
    image.src = url;
  });

const getCroppedImg = async (
  imageSrc: string,
  pixelCrop: { x: number; y: number; width: number; height: number },
) => {
  const image = await createImage(imageSrc);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    return null;
  }

  // Set canvas size to 96x96
  canvas.width = 96;
  canvas.height = 96;

  // Draw cropped image
  ctx.drawImage(
    image,
    pixelCrop.x,
    pixelCrop.y,
    pixelCrop.width,
    pixelCrop.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );

  return canvas.toDataURL("image/jpeg");
};

export default ImageCropper;
