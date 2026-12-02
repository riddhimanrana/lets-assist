import Image from "next/image";
import { Sparkles } from "lucide-react";

type Field = {
  label: string;
  signer: "Volunteer" | "Parent or guardian";
  signature?: boolean;
  /** Position on the scanned page, in percent of its width and height. */
  box: { left: number; top: number; width: number; height: number };
};

// The fields the waiver reader finds on the example form, placed over the
// printed lines they belong to.
const fields: Field[] = [
  {
    label: "Volunteer name",
    signer: "Volunteer",
    box: { left: 26.7, top: 54.4, width: 40.9, height: 3.4 },
  },
  {
    label: "Date of birth",
    signer: "Volunteer",
    box: { left: 24.4, top: 59.4, width: 43.1, height: 3.4 },
  },
  {
    label: "Phone",
    signer: "Volunteer",
    box: { left: 20.3, top: 64.6, width: 47.2, height: 3.4 },
  },
  {
    label: "Emergency contact",
    signer: "Volunteer",
    box: { left: 28.7, top: 69.9, width: 39.2, height: 3.4 },
  },
  {
    label: "Photo release",
    signer: "Volunteer",
    box: { left: 15.5, top: 76, width: 2, height: 3.6 },
  },
  {
    label: "Volunteer signature",
    signer: "Volunteer",
    signature: true,
    box: { left: 29, top: 84.1, width: 36.2, height: 4.2 },
  },
  {
    label: "Date",
    signer: "Volunteer",
    box: { left: 71.9, top: 84.2, width: 13.6, height: 4.2 },
  },
  {
    label: "Guardian signature",
    signer: "Parent or guardian",
    signature: true,
    box: { left: 41.9, top: 90.8, width: 24.4, height: 4.2 },
  },
  {
    label: "Date",
    signer: "Parent or guardian",
    box: { left: 71.9, top: 91, width: 13.6, height: 4.2 },
  },
];

const signers = ["Volunteer", "Parent or guardian"] as const;

/**
 * An uploaded waiver with the fields the AI reader found drawn over it, and
 * the same fields grouped by who fills them in. Static: the caller supplies
 * the text alternative.
 */
export function WaiverPreview() {
  return (
    <div className="@container overflow-hidden rounded-2xl border bg-background">
      <div className="flex flex-col @2xl:flex-row">
        {/* The page keeps its own shape so the outlines stay on their lines. */}
        <div className="flex items-center bg-white @2xl:w-3/5">
          <div className="relative aspect-[1264/704] w-full">
            <Image
              src="/images/landing/waiver-form.jpg"
              alt=""
              fill
              sizes="(min-width: 1024px) 480px, 100vw"
              className="object-cover"
            />
            {fields.map((field, index) => (
              <div
                key={index}
                className={`absolute rounded-[3px] border-2 ${field.signature ? "border-primary bg-primary/15" : "border-info bg-info/10"}`}
                style={{
                  left: `${field.box.left}%`,
                  top: `${field.box.top}%`,
                  width: `${field.box.width}%`,
                  height: `${field.box.height}%`,
                }}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-1 flex-col border-t @2xl:border-t-0 @2xl:border-l">
          <p className="flex items-center gap-2 px-4 pt-3 pb-2 text-xs text-muted-foreground">
            <Sparkles className="size-4" />
            Found {fields.length} fields on your PDF
          </p>
          {signers.map((signer) => (
            <div key={signer} className="border-t px-4 py-3">
              <p className="text-sm font-medium">{signer}</p>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {fields
                  .filter((field) => field.signer === signer)
                  .map((field, index) => (
                    <li
                      key={index}
                      className={`rounded-md border px-1.5 py-0.5 text-xs ${field.signature ? "border-primary/30 bg-primary/10 text-foreground" : "border-info/25 bg-info/10 text-foreground"}`}
                    >
                      {field.label}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
          <p className="mt-auto border-t px-4 py-3 text-xs text-muted-foreground">
            Move or add a field if one is off, then volunteers sign online.
          </p>
        </div>
      </div>
    </div>
  );
}
