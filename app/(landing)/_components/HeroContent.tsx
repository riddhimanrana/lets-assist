"use client";

import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import ProjectDetails from "@/app/projects/[id]/ProjectDetails";
import type { Organization, Project } from "@/types";
import type { ProjectCreatorProfileRecord } from "@/lib/profile/public";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { landingDemoAssets } from "./landing-demo-assets";
import { HeroHeading } from "./HeroHeading";
import { MotionLinkButton } from "./MotionLinkButton";
import { LandingDemoWindowChrome } from "./LandingDemoWindowChrome";
import { landingDemoDate } from "./landing-demo-dates";

export { ProjectDemo } from "./ProjectDemo";

const { projectImage: PROJECT_IMAGE, coordinatorImage: COORDINATOR_IMAGE } =
  landingDemoAssets(process.env.NEXT_PUBLIC_SUPABASE_URL);
// Display only: the example is not a live signup destination.
const PROJECT_DISPLAY_URL = "Interactive demo · Illustrative dates";

function buildDemoProject(demoDateAnchor: string): {
  project: Project;
  creator: ProjectCreatorProfileRecord;
  organization: Organization;
} {
  const dayOne = landingDemoDate(demoDateAnchor, 31);
  const dayTwo = landingDemoDate(demoDateAnchor, 32);

  const organization: Organization = {
    id: "demo-org-dvhs",
    name: "Dougherty Valley High School",
    username: "dvhs",
    type: "school",
    verified: true,
    logo_url: "/logos/dvhs.png",
    description: "Demo organization for the landing page.",
  };

  const creator: ProjectCreatorProfileRecord = {
    id: "demo-creator",
    username: "riddhimanrana",
    full_name: "Riddhiman Rana",
    avatar_url: COORDINATOR_IMAGE,
    email: "volunteer@example.org",
    created_at: "2024-01-01T00:00:00.000Z",
    profile_visibility: "public",
    trusted_member: true,
  };

  const project: Project = {
    id: "demo-santa-cruz-cleanup",
    title: "Santa Cruz Beach Cleanup",
    description:
      "Join us for a community beach cleanup event in Santa Cruz. We will have multiple cleanup teams across the boardwalk, shoreline, and sorting station. All supplies will be provided. Please wear comfortable clothing and closed-toe shoes.",
    location: "Santa Cruz Beach Boardwalk Parking",
    location_data: {
      text: "515 Beach St, Santa Cruz, CA 95060, USA",
      display_name: "Santa Cruz Beach Boardwalk Parking",
      coordinates: {
        latitude: 36.9642,
        longitude: -122.0246,
      },
    },
    event_type: "multiDay",
    verification_method: "qr-code",
    require_login: false,
    enable_volunteer_comments: false,
    show_attendees_publicly: false,
    waiver_required: false,
    creator_id: creator.id,
    schedule: {
      multiDay: [
        {
          date: dayOne,
          slots: [
            {
              name: "Morning shoreline team",
              startTime: "09:00",
              endTime: "11:30",
              volunteers: 25,
            },
            {
              name: "Supply table",
              startTime: "10:00",
              endTime: "13:00",
              volunteers: 8,
            },
          ],
        },
        {
          date: dayTwo,
          slots: [
            {
              name: "Afternoon cleanup team",
              startTime: "13:00",
              endTime: "16:00",
              volunteers: 25,
            },
            {
              name: "Recycling sort station",
              startTime: "15:00",
              endTime: "17:00",
              volunteers: 12,
            },
          ],
        },
      ],
    },
    status: "upcoming",
    visibility: "public",
    organization_id: organization.id,
    organization,
    pause_signups: false,
    profiles: {
      full_name: creator.full_name,
      email: creator.email,
      avatar_url: creator.avatar_url,
      username: creator.username,
      created_at: creator.created_at,
      profile_visibility: "public",
    },
    created_at: "2024-01-01T00:00:00.000Z",
    cover_image_url: PROJECT_IMAGE,
    project_timezone: "America/Los_Angeles",
  };

  return { project, creator, organization };
}

function RealProjectDemoWindow({ demoDateAnchor }: { demoDateAnchor: string }) {
  const [demoScrollEnabled, setDemoScrollEnabled] = useState(false);
  const demoWindowRef = useRef<HTMLDivElement>(null);
  const { project, creator, organization } = useMemo(
    () => buildDemoProject(demoDateAnchor),
    [demoDateAnchor],
  );
  const remainingSlots = useMemo(
    () => ({
      [`${project.schedule.multiDay?.[0]?.date}-0-0`]: 14,
      [`${project.schedule.multiDay?.[0]?.date}-0-1`]: 5,
      [`${project.schedule.multiDay?.[1]?.date}-1-0`]: 9,
      [`${project.schedule.multiDay?.[1]?.date}-1-1`]: 7,
    }),
    [project.schedule.multiDay],
  );

  useEffect(() => {
    if (!demoScrollEnabled) {
      return;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (!demoWindowRef.current?.contains(event.target as Node)) {
        setDemoScrollEnabled(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [demoScrollEnabled]);

  return (
    <motion.div
      initial={false}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
      className="relative mx-auto w-full max-w-6xl"
      id="live-demo"
    >
      <div
        ref={demoWindowRef}
        className="relative overflow-hidden rounded-[1.75rem] border bg-background shadow-(--card-shadow)"
        onClickCapture={(event) => {
          const target = event.target as HTMLElement;
          if (target.closest("[data-demo-scroll-toggle]")) {
            return;
          }
          setDemoScrollEnabled(true);
        }}
      >
        <LandingDemoWindowChrome displayUrl={PROJECT_DISPLAY_URL} />
        <div
          className={cn(
            "max-h-[78svh] overflow-hidden md:max-h-[720px] lg:max-h-[760px]",
            demoScrollEnabled && "md:overflow-y-auto md:overscroll-contain",
            demoScrollEnabled && "la-demo-scroll-region",
          )}
          data-lenis-prevent={demoScrollEnabled ? true : undefined}
        >
          <ProjectDetails
            project={project}
            creator={creator}
            organization={organization}
            initialSlotData={{
              remainingSlots,
              userSignups: {},
              rejectedSlots: {},
              attendedSlots: {},
              pendingSlots: {},
            }}
            initialIsCreator={false}
            initialCanManageProject={false}
            initialUser={null}
            userSignupsData={[]}
            allSignups={[]}
            demoMode
            demoPublicAttendees={[]}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-pressed={demoScrollEnabled}
          onClick={() => setDemoScrollEnabled((enabled) => !enabled)}
          data-demo-scroll-toggle
          className="absolute bottom-14 right-3 z-30 hidden h-8 rounded-full bg-background/90 px-3 text-xs font-medium shadow-md backdrop-blur md:inline-flex"
        >
          {demoScrollEnabled
            ? "Demo scroll on"
            : "Click here to scroll on this demo"}
        </Button>
      </div>
      <div className="pointer-events-none relative z-20 mx-auto -mt-4 h-48 max-w-6xl sm:-mt-10 sm:h-44">
        <svg
          aria-hidden
          viewBox="0 0 118 150"
          className="absolute right-0 top-2 h-28 w-24 text-foreground sm:-right-1 sm:top-0 sm:h-36 sm:w-32"
          fill="none"
        >
          <path
            d="M93 133C121 93 85 36 24 15"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M88 129C113 91 82 40 28 18"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.45"
          />
          <path
            d="M24 15C34 26 41 37 47 50"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 15C40 14 54 16 67 22"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <p className="font-cheese-milky absolute bottom-2 left-1/2 m-0 -translate-x-1/2 -rotate-2 whitespace-nowrap text-center text-2xl leading-none text-foreground sm:bottom-0 sm:left-auto sm:right-0 sm:translate-x-0 sm:text-3xl">
          try our interactive demo
        </p>
      </div>
    </motion.div>
  );
}

export const HeroContent = ({ demoDateAnchor }: { demoDateAnchor: string }) => {
  const [awardDialogOpen, setAwardDialogOpen] = useState(false);

  return (
    <section className="relative isolate mx-auto w-full max-w-6xl px-4 pb-12 pt-6 sm:px-6 sm:pt-10 md:pb-16 md:pt-16">
      <div className="mx-auto flex max-w-5xl flex-col items-center text-center">
        <Dialog open={awardDialogOpen} onOpenChange={setAwardDialogOpen}>
          <DialogTrigger
            render={
              <button
                type="button"
                className="group flex items-center gap-2 rounded-full border bg-background/80 px-3 py-1.5 text-[0.6875rem] font-medium text-muted-foreground shadow-xs backdrop-blur sm:text-xs transition-colors hover:border-primary/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Image
                  src="/logos/congressional-app-challenge-cropped.svg"
                  alt=""
                  width={24}
                  height={16}
                  className="h-4 w-auto object-contain transition-transform duration-300 group-hover:scale-105"
                  style={{
                    filter:
                      "drop-shadow(0 0 0.65px rgba(255,255,255,0.95)) drop-shadow(0 0 1.25px rgba(255,255,255,0.7))",
                  }}
                />
                Awarded Special Recognition at 2025 Congressional App Challenge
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

        <HeroHeading className="mt-4 max-w-5xl text-balance text-[2.25rem] font-semibold leading-[1.02] tracking-[-0.03em] text-foreground sm:mt-5 sm:text-6xl sm:leading-[0.98] md:text-[5rem]" />

        {/*
          The hero is the first thing in the response. Its copy, links, demo
          render in their final state, so they are readable
          before any script runs and in a tab whose animation frames are
          paused. The headline above is the one exception: its letters play a
          CSS entrance that ends in the same final state.
        */}
        <motion.p
          initial={false}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ delay: 0.78, duration: 0.58, ease: [0.16, 1, 0.3, 1] }}
          className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted-foreground sm:mt-5 sm:max-w-2xl sm:text-lg sm:leading-8"
        >
          Find a shift and keep a record of your service. Organizing a group?
          Bring your volunteers, events, and outreach into one workspace.
        </motion.p>

        <motion.div
          initial={false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.95, duration: 0.48, ease: [0.16, 1, 0.3, 1] }}
          className="mt-5 flex w-full max-w-[560px] flex-col items-center justify-center gap-2 sm:mt-7 sm:gap-3 sm:w-auto sm:max-w-none sm:flex-row"
        >
          <MotionLinkButton href="/projects">
            Find a volunteer project
          </MotionLinkButton>
          <MotionLinkButton href="#org-tooling" tone="outline">
            Explore the organizer dashboard
          </MotionLinkButton>
        </motion.div>
        <p className="mt-3 text-xs text-muted-foreground sm:mt-4 sm:text-sm">
          New to volunteering?{" "}
          <Link
            href="#journey"
            className="font-medium text-foreground underline underline-offset-4 hover:text-primary focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          >
            See how volunteering works
          </Link>
        </p>
      </div>

      <motion.div
        initial={false}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        transition={{ delay: 1.12, duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
        className="mt-7 sm:mt-10"
      >
        <RealProjectDemoWindow demoDateAnchor={demoDateAnchor} />
      </motion.div>
    </section>
  );
};
