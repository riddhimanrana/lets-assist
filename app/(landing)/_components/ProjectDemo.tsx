"use client";

import Image from "next/image";
import Link from "next/link";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  Clock,
  FileText,
  Mail,
  MapPin,
  QrCode,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";

import { ProjectSignupForm } from "@/app/projects/[id]/ProjectForm";
import {
  SlotAttendeesDropdown,
  type SlotAttendee,
} from "@/components/projects/SlotAttendeesDropdown";
import type { AnonymousSignupData } from "@/types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { landingDemoAssets } from "./landing-demo-assets";
import { landingDemoSaturday } from "./landing-demo-dates";

const {
  projectId: PROJECT_ID,
  projectImage: PROJECT_IMAGE,
  coordinatorImage: COORDINATOR_IMAGE,
} = landingDemoAssets(process.env.NEXT_PUBLIC_SUPABASE_URL);
const PROJECT_HREF = "/projects";

const attendees = [
  { name: "Maya", avatar: "/demo/avatars/maya-chen.png" },
  { name: "Jordan", avatar: "/demo/avatars/jordan-lee.png" },
  { name: "Avery", avatar: "/demo/avatars/avery-patel.png" },
  { name: "Priya", avatar: "/demo/avatars/priya-shah.png" },
  { name: "Anonymous", avatar: null },
];

const slotAttendees: Record<string, SlotAttendee[]> = {
  "East Side Beach Cleanup": [
    {
      signup_id: "demo-east-1",
      schedule_id: "east",
      user_id: null,
      full_name: "Anonymous Volunteer",
      username: "",
      avatar_url: "",
      volunteer_comment: "Bringing gloves and trash bags.",
      is_anonymous: true,
      anonymous_name: "Anonymous Volunteer",
    },
    {
      signup_id: "demo-east-2",
      schedule_id: "east",
      user_id: null,
      full_name: "Maya C.",
      username: "",
      avatar_url: "",
      volunteer_comment: "Can help sort recycling.",
      is_anonymous: true,
      anonymous_name: "Maya C.",
    },
    {
      signup_id: "demo-east-3",
      schedule_id: "east",
      user_id: null,
      full_name: "Jordan",
      username: "",
      avatar_url: "",
      volunteer_comment: "",
      is_anonymous: true,
      anonymous_name: "Jordan",
    },
  ],
  "West Side Beach Cleanup": [
    {
      signup_id: "demo-west-1",
      schedule_id: "west",
      user_id: null,
      full_name: "Avery",
      username: "",
      avatar_url: "",
      volunteer_comment: "Joining with two friends.",
      is_anonymous: true,
      anonymous_name: "Avery",
    },
    {
      signup_id: "demo-west-2",
      schedule_id: "west",
      user_id: null,
      full_name: "Anonymous Volunteer",
      username: "",
      avatar_url: "",
      volunteer_comment: "",
      is_anonymous: true,
      anonymous_name: "Anonymous Volunteer",
    },
  ],
};

function formatProjectDate(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function ProjectSlotCard({
  title,
  time,
  spots,
  progress,
  onSignup,
}: {
  title: string;
  time: string;
  spots: string;
  progress: string;
  onSignup: () => void;
}) {
  return (
    <div className="rounded-lg border bg-card/50 p-3 transition-colors hover:bg-card/80 sm:p-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold sm:text-base">{title}</h3>
          <div className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground sm:text-sm">
            <div className="flex items-center gap-1.5">
              <Clock className="size-3.5 shrink-0" />
              <span>{time}</span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
                PDT
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Users className="size-3.5 shrink-0" />
              <span>{spots}</span>
            </div>
          </div>
        </div>
        <Button size="sm" className="w-full sm:w-auto" onClick={onSignup}>
          Sign Up
        </Button>
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
        <motion.div
          className="h-full rounded-full bg-primary"
          initial={{ width: 0 }}
          animate={{ width: progress }}
          transition={{ duration: 0.8, delay: 0.1 }}
        />
      </div>
      <SlotAttendeesDropdown attendees={slotAttendees[title] ?? []} />
    </div>
  );
}

function SignupRequirement({
  icon: Icon,
  children,
}: {
  icon: typeof Users;
  children: React.ReactNode;
}) {
  return (
    <Badge variant="secondary" className="gap-1.5 rounded-full font-normal">
      <Icon className="size-3" />
      {children}
    </Badge>
  );
}

export function ProjectDemo({ demoDateAnchor }: { demoDateAnchor: string }) {
  const shouldReduceMotion = useReducedMotion();
  const [signupDialogOpen, setSignupDialogOpen] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState("East Side Beach Cleanup");
  const [demoSubmitted, setDemoSubmitted] = useState(false);
  const projectDate = useMemo(
    () => landingDemoSaturday(demoDateAnchor),
    [demoDateAnchor],
  );
  const formattedDate = formatProjectDate(projectDate);
  const signupSlots = [
    {
      title: "East Side Beach Cleanup",
      time: "9:00 AM - 12:00 PM",
      spots: "14 of 25 spots left",
      progress: "44%",
    },
    {
      title: "West Side Beach Cleanup",
      time: "1:00 PM - 4:00 PM",
      spots: "9 of 25 spots left",
      progress: "64%",
    },
  ];

  const openDemoSignup = (slotTitle: string) => {
    setSelectedSlot(slotTitle);
    setDemoSubmitted(false);
    setSignupDialogOpen(true);
  };

  const handleDemoSubmit = (_values: AnonymousSignupData) => {
    setDemoSubmitted(true);
  };

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: 28, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
      className="relative mx-auto w-full max-w-6xl"
    >
      <Card className="relative overflow-hidden border">
        <CardContent className="p-0">
          <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_390px]">
            <div className="p-4 sm:p-6 lg:p-8">
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <Badge className="gap-1.5 rounded-full bg-success/15 text-success hover:bg-success/15">
                  <CheckCircle2 className="size-3" />
                  Open for signups
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  Anonymous signups allowed
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  Public attendee list
                </Badge>
              </div>

              <Link href={PROJECT_HREF} className="group block">
                <h2 className="text-3xl font-semibold leading-tight tracking-tight text-foreground sm:text-4xl">
                  Santa Cruz Beach Cleanup
                </h2>
              </Link>
              <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                <MapPin className="size-4" />
                Santa Cruz Beach Boardwalk Parking
              </p>

              <Card className="mt-6 shadow-none">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">
                    About this Project
                  </CardTitle>
                </CardHeader>
                <CardContent className="pt-0 text-sm leading-7 text-muted-foreground">
                  Join a community beach cleanup in Santa Cruz. Volunteers split
                  into shoreline teams, collect debris, sort supplies, and log
                  verified service hours with certificate-ready proof.
                </CardContent>
              </Card>

              <Card className="mt-4 shadow-none">
                <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
                  <CardTitle className="text-base">
                    Volunteer Opportunities
                  </CardTitle>
                  <Button asChild variant="outline" size="sm">
                    <Link href={PROJECT_HREF}>Find an opportunity</Link>
                  </Button>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 pt-0">
                  <p className="text-sm font-medium">{formattedDate}</p>
                  {signupSlots.map((slot) => (
                    <ProjectSlotCard
                      key={slot.title}
                      title={slot.title}
                      time={slot.time}
                      spots={slot.spots}
                      progress={slot.progress}
                      onSignup={() => openDemoSignup(slot.title)}
                    />
                  ))}
                </CardContent>
              </Card>
            </div>

            <aside className="border-t bg-muted/20 p-4 sm:p-6 lg:border-l lg:border-t-0">
              <Card className="overflow-hidden shadow-none">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Project Details</CardTitle>
                </CardHeader>
                <CardContent className="pt-0">
                  <p className="mb-2 text-sm text-muted-foreground">
                    Project Image
                  </p>
                  <Link
                    href={PROJECT_HREF}
                    className="group relative block aspect-video overflow-hidden rounded-xl border bg-muted"
                  >
                    <Image
                      src={PROJECT_IMAGE}
                      alt="Santa Cruz Beach Cleanup"
                      fill
                      priority
                      loading="eager"
                      sizes="(min-width: 1024px) 360px, 90vw"
                      className="object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <span className="absolute bottom-3 right-3 rounded-full bg-background/90 px-3 py-1.5 text-sm font-medium text-foreground shadow-sm backdrop-blur">
                      View
                    </span>
                  </Link>

                  <div className="mt-5">
                    <p className="mb-3 text-sm text-muted-foreground">
                      Project Coordinator
                    </p>
                    <div className="flex items-center gap-3">
                      <Avatar>
                        <AvatarImage
                          src={COORDINATOR_IMAGE}
                          alt="Riddhiman Rana"
                        />
                        <AvatarFallback>RR</AvatarFallback>
                      </Avatar>
                      <div>
                        <p className="text-sm font-semibold">Riddhiman Rana</p>
                        <p className="text-sm text-muted-foreground">
                          @riddhimanrana
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="my-5 h-px bg-border" />

                  <div>
                    <p className="mb-3 text-sm text-muted-foreground">
                      Signed up
                    </p>
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex -space-x-2">
                        {attendees.map((attendee) => (
                          <Avatar
                            key={attendee.name}
                            className="size-9 border-2 border-card"
                          >
                            {attendee.avatar ? (
                              <AvatarImage
                                src={attendee.avatar}
                                alt={attendee.name}
                              />
                            ) : null}
                            <AvatarFallback>
                              {attendee.name.slice(0, 1)}
                            </AvatarFallback>
                          </Avatar>
                        ))}
                      </div>
                      <p className="text-sm font-medium">+32 more</p>
                    </div>
                  </div>

                  <div className="mt-5 flex flex-wrap gap-2">
                    <SignupRequirement icon={Users}>
                      Anonymous signups
                    </SignupRequirement>
                    <SignupRequirement icon={FileText}>
                      Waiver
                    </SignupRequirement>
                    <SignupRequirement icon={QrCode}>
                      QR check-in
                    </SignupRequirement>
                  </div>

                  <Button asChild variant="outline" className="mt-5 w-full">
                    <Link href={PROJECT_HREF}>
                      <Mail data-icon="inline-start" />
                      Contact Project Coordinator
                    </Link>
                  </Button>
                </CardContent>
              </Card>
            </aside>
          </div>
        </CardContent>
      </Card>
      <Dialog
        open={signupDialogOpen}
        onOpenChange={(open) => {
          setSignupDialogOpen(open);
          if (!open) {
            setDemoSubmitted(false);
          }
        }}
      >
        <DialogContent className="max-h-[90vh] w-[95vw] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Quick Sign Up</DialogTitle>
            <DialogDescription>
              {selectedSlot} for Santa Cruz Beach Cleanup. This is the same
              anonymous signup flow used on public project pages.
            </DialogDescription>
          </DialogHeader>
          {demoSubmitted ? (
            <div className="space-y-4">
              <Alert className="border-primary/30 bg-primary/5">
                <CheckCircle2 className="h-4 w-4 text-primary" />
                <AlertTitle>This is just a demo.</AlertTitle>
                <AlertDescription>
                  No signup was created. On a live project, this form confirms
                  the volunteer by email and updates the project roster.
                </AlertDescription>
              </Alert>
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                <Button
                  variant="outline"
                  onClick={() => setSignupDialogOpen(false)}
                >
                  Close
                </Button>
                <Button asChild>
                  <Link href={PROJECT_HREF}>Browse upcoming projects</Link>
                </Button>
              </div>
            </div>
          ) : (
            <ProjectSignupForm
              onSubmit={handleDemoSubmit}
              onCancel={() => setSignupDialogOpen(false)}
              showCommentField
              enableSavedInfoReuse={false}
              projectId={PROJECT_ID}
              waiverRequired={false}
            />
          )}
        </DialogContent>
      </Dialog>
    </motion.div>
  );
}
