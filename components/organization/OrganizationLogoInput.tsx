"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { Building2, Upload, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldTitle } from "@/components/ui/field";

const ImageCropper = dynamic(() => import("@/components/shared/ImageCropper"), {
  loading: () => <p role="status">Loading image editor…</p>,
});

export default function OrganizationLogoInput({
  value,
  onChange,
}: {
  value: string | null | undefined;
  onChange: (value: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(
    () => () => {
      if (source) URL.revokeObjectURL(source);
    },
    [source],
  );

  return (
    <Field>
      <FieldTitle>Logo</FieldTitle>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar className="size-16">
          <AvatarImage src={value || undefined} alt="Organization logo" />
          <AvatarFallback>
            <Building2 className="text-muted-foreground size-7" />
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            className="hidden"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (
                !["image/jpeg", "image/png", "image/webp"].includes(
                  file.type,
                ) ||
                !file.size ||
                file.size > 5 * 1024 * 1024
              ) {
                setError("Choose a JPG, PNG or WebP image up to 5 MB.");
                return;
              }
              setError(null);
              setSource(URL.createObjectURL(file));
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => input.current?.click()}
          >
            <Upload />
            {value ? "Change logo" : "Upload logo"}
          </Button>
          {value && (
            <Button
              variant="ghost"
              type="button"
              onClick={() => {
                onChange(null);
                setError(null);
              }}
            >
              <X />
              Remove
            </Button>
          )}
        </div>
      </div>
      <FieldDescription>
        Optional. Choose a square JPG, PNG or WebP up to 5 MB.
      </FieldDescription>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <Dialog
        open={!!source}
        onOpenChange={(open) => {
          if (!open) setSource(null);
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
          <DialogTitle>Crop organization logo</DialogTitle>
          <DialogDescription>
            Check the preview, then save your organization to apply the logo.
          </DialogDescription>
          {source && (
            <ImageCropper
              imageSrc={source}
              confirmLabel="Use logo"
              onCropComplete={(image) => {
                onChange(image);
                setSource(null);
              }}
              onCancel={() => setSource(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </Field>
  );
}
