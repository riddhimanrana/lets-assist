"use client";

import { useCallback, useRef, useState } from "react";
import { Download } from "lucide-react";
import qrcode from "qrcode-generator";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Render whole device pixels with a four-module white border, including on dark pages. */
export function paintQr(
  canvas: HTMLCanvasElement,
  url: string,
  logo?: HTMLImageElement,
) {
  const qr = qrcode(0, "H");
  qr.addData(url);
  qr.make();
  const count = qr.getModuleCount();
  const unit = Math.ceil(720 / (count + 8));
  canvas.width = canvas.height = (count + 8) * unit;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "black";
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col))
        ctx.fillRect((col + 4) * unit, (row + 4) * unit, unit, unit);
    }
  }

  if (!logo) return;
  const center = canvas.width / 2;
  const side = Math.round(count * 0.2) * unit;
  ctx.fillStyle = "white";
  ctx.beginPath();
  ctx.arc(center, center, side / 2 + unit, 0, 2 * Math.PI);
  ctx.fill();
  ctx.drawImage(logo, center - side / 2, center - side / 2, side, side);
}

export default function JoinQr({
  url,
  code,
  name,
}: {
  url: string;
  code: string;
  name: string;
}) {
  const qr = useRef<HTMLCanvasElement | null>(null);
  const [readyUrl, setReadyUrl] = useState("");
  const draw = useCallback(
    (element: HTMLCanvasElement | null) => {
      qr.current = null;
      if (!element) return;
      const logo = new Image();
      const finish = (image?: HTMLImageElement) => {
        try {
          paintQr(element, url, image);
          qr.current = element;
          setReadyUrl(url);
        } catch {
          toast.error("QR code unavailable. Share the link instead.");
        }
      };
      logo.onload = () => finish(logo);
      logo.onerror = () => finish();
      logo.src = "/logo.png";
      return () => {
        logo.onload = logo.onerror = null;
        qr.current = null;
      };
    },
    [url],
  );

  function download(card: boolean) {
    try {
      const source = qr.current;
      if (!source) throw new Error("QR unavailable");
      let output = source;
      if (card) {
        output = document.createElement("canvas");
        output.width = 1080;
        output.height = 1440;
        const ctx = output.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 1080, 1440);
        ctx.fillStyle = "#147a40";
        ctx.textAlign = "center";
        ctx.font = "bold 44px system-ui";
        ctx.fillText("Join us on Let's Assist", 540, 100);
        ctx.fillStyle = "#161b18";
        ctx.font = "bold 56px system-ui";
        ctx.fillText(name, 540, 210, 980);
        ctx.drawImage(source, (1080 - source.width) / 2, 285);
        ctx.font = "38px system-ui";
        ctx.fillText("Scan to join or enter this code", 540, 1135);
        ctx.font = "bold 98px monospace";
        ctx.fillText(code.slice(0, 3) + " " + code.slice(3), 540, 1266);
        ctx.font = "36px system-ui";
        ctx.fillText(new URL(url).host + "/organization/join", 540, 1360, 980);
      }
      const link = document.createElement("a");
      link.download = `${name.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 64)}-join-${card ? "card" : "qr"}.png`;
      link.href = output.toDataURL("image/png");
      link.click();
    } catch {
      toast.error(
        "Could not download the QR code. Copy the invitation link instead.",
      );
    }
  }
  return (
    <figure className="mx-auto grid w-fit justify-items-center gap-2">
      <canvas
        key={url}
        ref={draw}
        aria-busy={readyUrl !== url}
        className="size-44 max-w-full rounded-lg border"
        role="img"
        aria-label={`Scan to join ${name}`}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={readyUrl !== url}
        onClick={() => download(true)}
      >
        <Download data-icon="inline-start" aria-hidden="true" />
        Download join card
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={readyUrl !== url}
        onClick={() => download(false)}
      >
        Download QR code
      </Button>
    </figure>
  );
}
