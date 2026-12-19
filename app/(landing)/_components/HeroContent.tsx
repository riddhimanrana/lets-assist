"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowDown } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { HeroHeading } from "./HeroHeading";
import { MotionLinkButton } from "./MotionLinkButton";
import { ShiftPreview } from "./ShiftPreview";

export function HeroContent({ demoDateAnchor }: { demoDateAnchor: string }) {
  const [awardDialogOpen, setAwardDialogOpen] = useState(false);

  return (
    <section className="mx-auto grid w-full max-w-7xl items-center gap-10 px-4 pt-6 pb-12 sm:px-6 sm:pt-10 md:pb-16 lg:grid-cols-[1.1fr_1fr] lg:gap-12 lg:px-10 lg:py-20 xl:gap-16">
      <div className="mx-auto flex min-w-0 flex-col items-center text-center lg:mx-0 lg:items-start lg:text-left">
        <Dialog open={awardDialogOpen} onOpenChange={setAwardDialogOpen}>
          <DialogTrigger
            render={
              <button
                type="button"
                className="text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex min-h-9 items-center gap-2 rounded-md text-left text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none sm:text-sm"
              >
                <Image
                  src="/logos/congressional-app-challenge-cropped.svg"
                  alt=""
                  width={24}
                  height={16}
                  className="h-4 w-auto object-contain"
                  style={{
                    filter:
                      "drop-shadow(0 0 0.65px rgba(255,255,255,0.95)) drop-shadow(0 0 1.25px rgba(255,255,255,0.7))",
                  }}
                />
                2025 Congressional App Challenge · Special recognition
              </button>
            }
          />
          <DialogContent className="max-h-[90vh] w-[95vw] overflow-y-auto p-0 sm:max-w-3xl">
            <div className="relative aspect-[4/3] w-full overflow-hidden rounded-t-lg bg-muted">
              <Image
                src="/images/congressional-recognition-certificate.jpeg"
                alt="Certificate of Special Congressional Recognition for the 2025 Congressional App Challenge"
                fill
                sizes="(min-width: 768px) 720px, 95vw"
                className="object-cover"
              />
            </div>
            <DialogHeader className="px-6 pb-6 text-left">
              <DialogTitle className="text-2xl font-semibold tracking-tight">
                Congressional recognition
              </DialogTitle>
              <DialogDescription className="text-sm leading-6">
                Let&apos;s Assist received a Certificate of Special
                Congressional Recognition from Congressman Mark DeSaulnier for
                the 2025 Congressional App Challenge. The recognition was
                presented to Riddhiman Rana for building software that helps
                communities coordinate volunteering, signups, and service
                records.
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>

        <HeroHeading className="mt-4 text-[clamp(2rem,10vw,4.75rem)] leading-[1.02] font-semibold tracking-[-0.045em] text-foreground sm:leading-[0.98] lg:text-[clamp(3.25rem,5.15vw,4.125rem)]" />
        <p className="text-muted-foreground mt-5 max-w-xl text-base leading-7 text-pretty sm:text-lg sm:leading-8">
          Find a shift and keep a record of your service. Running an event?
          Share one signup link, check people in by QR code or on paper, and
          issue certificates for the hours they worked.
        </p>
        <div className="mt-6 flex w-full flex-col items-center gap-2 sm:mt-8 sm:w-auto sm:flex-row sm:gap-3 lg:flex-wrap">
          <MotionLinkButton href="/projects">
            Find a volunteer project
          </MotionLinkButton>
          <MotionLinkButton href="#org-tooling" tone="outline">
            Explore the organizer dashboard
          </MotionLinkButton>
        </div>
        <Link
          href="#journey"
          className="hover:text-foreground text-muted-foreground focus-visible:ring-ring mt-4 inline-flex min-h-10 items-center gap-2 rounded-md text-sm font-medium underline underline-offset-4 focus-visible:ring-2 focus-visible:outline-none"
        >
          See how volunteering works
          <ArrowDown className="size-4" aria-hidden="true" />
        </Link>
      </div>
      <ShiftPreview demoDateAnchor={demoDateAnchor} />
    </section>
  );
}
