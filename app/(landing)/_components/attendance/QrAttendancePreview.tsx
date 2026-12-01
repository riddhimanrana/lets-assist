import Image from "next/image";

/**
 * Frames from the check-in demo: the printed event code, the phone camera on
 * it, and the confirmation a volunteer sees. Each image carries its own text.
 */
export function QrAttendancePreview() {
  return (
    <div className="flex h-full flex-col gap-3">
      <div className="relative aspect-[984/640] overflow-hidden rounded-2xl border bg-muted md:aspect-auto md:flex-1">
        <Image
          src="/images/landing/qr-scan-event.jpg"
          alt="A volunteer outdoors scanning a printed event QR code"
          fill
          sizes="(min-width: 768px) 360px, 100vw"
          className="object-cover"
        />
      </div>
      <div className="grid h-36 flex-none grid-cols-2 gap-3">
        <div className="relative overflow-hidden rounded-xl border bg-muted">
          <Image
            src="/images/landing/qr-scan-phone.jpg"
            alt="Phone camera pointed at an event code"
            fill
            sizes="(min-width: 768px) 180px, 50vw"
            className="object-cover object-top"
          />
        </div>
        <div className="relative overflow-hidden rounded-xl border bg-muted">
          <Image
            src="/images/landing/qr-check-in-success.jpg"
            alt="Successful check-in screen with the event and recorded time"
            fill
            sizes="(min-width: 768px) 180px, 50vw"
            className="object-cover object-top"
          />
        </div>
      </div>
    </div>
  );
}
