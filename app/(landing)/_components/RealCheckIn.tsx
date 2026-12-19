import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";

import { AutomaticAttendancePreview } from "./attendance/AutomaticAttendancePreview";
import { PaperAttendancePreview } from "./attendance/PaperAttendancePreview";
import { QrAttendancePreview } from "./attendance/QrAttendancePreview";
import { WaiverPreview } from "./attendance/WaiverPreview";

interface AttendanceMethod {
  title: string;
  desc: string;
  visual: ReactNode;
  /** Text alternative for a drawn mock. Photos carry their own alt text. */
  visualLabel?: string;
  isNew?: boolean;
  className?: string;
}

const methods: AttendanceMethod[] = [
  {
    title: "QR code check-in",
    desc: "Volunteers scan the event's code with their own phone to check in when they arrive and out when they leave.",
    visual: <QrAttendancePreview />,
  },
  {
    title: "Automatic check-in",
    desc: "Start with the full scheduled time for everyone who signed up. Review the list for absences and early departures before you publish hours.",
    visual: <AutomaticAttendancePreview />,
    visualLabel:
      "Example session from 9:00 AM to 12:00 PM where four volunteers who signed up are each credited three hours.",
  },
  {
    title: "Paper sheet scanning",
    desc: "Print a sign-in sheet for a site with limited reception. Upload a photo afterward, check the suggested names and times, then save the rows you approve.",
    visual: <PaperAttendancePreview />,
    visualLabel:
      "Phone photo of a printed sign-in sheet on a clipboard, with the event name, a QR code and handwritten times. Below it, the lines Let's Assist read from the photo: two are marked Looks right, including a walk-in who wrote their own name, and one is marked Needs a look because a time out was written as 1150.",
    isNew: true,
    // Full width beside its two siblings on tablets, one of three on desktop.
    className: "md:col-span-2 lg:col-span-1",
  },
];

export function RealCheckIn() {
  return (
    <section id="check-in" className="border-y bg-muted/20 py-16 sm:py-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6">
        <div className="max-w-3xl">
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Ways to take attendance
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base">
            Running the welcome table? Check volunteers in and out from your
            roster, or choose one of the methods below. Review the hours before
            publishing certificates. Use signup only when you just need a
            headcount.
          </p>
        </div>

        <div className="mt-10 grid gap-x-8 gap-y-12 md:grid-cols-2 lg:grid-cols-3">
          {methods.map((method) => (
            <article
              key={method.title}
              className={`flex min-w-0 flex-col ${method.className ?? ""}`}
            >
              <figure className="md:h-104 lg:h-116">
                {method.visualLabel ? (
                  <>
                    <div aria-hidden="true" className="h-full">
                      {method.visual}
                    </div>
                    <figcaption className="sr-only">
                      {method.visualLabel}
                    </figcaption>
                  </>
                ) : (
                  method.visual
                )}
              </figure>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <h3 className="text-xl font-semibold">{method.title}</h3>
                {method.isNew && <Badge>New</Badge>}
              </div>
              <p className="mt-2 max-w-xl text-sm leading-6 text-muted-foreground">
                {method.desc}
              </p>
            </article>
          ))}
        </div>

        <article className="mt-14 grid gap-x-8 gap-y-6 border-t pt-8 lg:grid-cols-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xl font-semibold">Waivers at signup</h3>
              <Badge>AI</Badge>
            </div>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              Upload your waiver PDF and review the suggested fields for each
              signer. Choose whether volunteers can sign online, upload a signed
              copy, or use either option.
            </p>
          </div>
          <figure className="min-w-0 lg:col-span-2">
            <div aria-hidden="true">
              <WaiverPreview />
            </div>
            <figcaption className="sr-only">
              Example volunteer waiver with nine fields found and outlined:
              name, date of birth, phone, emergency contact, a photo release
              checkbox, and a signature and date for the volunteer and for a
              parent or guardian.
            </figcaption>
          </figure>
        </article>
      </div>
    </section>
  );
}
