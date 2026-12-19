import type { EventFormState } from "@/hooks/use-event-form";
import {
  calculateOverallTimes,
  createEmptySchedule,
  type EventSlot,
} from "./event-schedules";

type Template = {
  title: string;
  description: string;
} & (
  | { eventType: "oneTime"; shift: Omit<EventSlot, "name"> }
  | { eventType: "sameDayMultiArea"; roles: readonly EventSlot[] }
  | { eventType: "multiDay"; days: readonly (readonly EventSlot[])[] }
);

// Deliberately no dates, location, access policy, or organization data.
// The same schedules drive the preview and the editable project.
export const projectTemplates = [
  {
    title: "Park cleanup",
    description:
      "Help pick up litter and sort recyclables around the park. Meet the team at the welcome table for supplies and an assigned area.",
    eventType: "oneTime",
    shift: { startTime: "09:00", endTime: "11:00", volunteers: 20 },
  },
  {
    title: "Community food drive",
    description:
      "Collect and sort pantry donations for local families. Choose a team to help set up tables, pack donations, or load boxes for delivery.",
    eventType: "sameDayMultiArea",
    roles: [
      {
        name: "Set up tables",
        startTime: "08:00",
        endTime: "09:00",
        volunteers: 4,
      },
      {
        name: "Sort donations",
        startTime: "09:00",
        endTime: "11:00",
        volunteers: 10,
      },
      {
        name: "Pack and load",
        startTime: "10:30",
        endTime: "12:00",
        volunteers: 6,
      },
    ],
  },
  {
    title: "School fair",
    description:
      "Get the school ready for the fair, welcome families, or help pack up. Choose a shift on setup day or join us during the fair.",
    eventType: "multiDay",
    days: [
      [
        {
          name: "Set up booths",
          startTime: "15:00",
          endTime: "17:00",
          volunteers: 8,
        },
      ],
      [
        {
          name: "Welcome families",
          startTime: "09:00",
          endTime: "11:00",
          volunteers: 4,
        },
        {
          name: "Run activity tables",
          startTime: "11:00",
          endTime: "13:00",
          volunteers: 12,
        },
        {
          name: "Pack up booths",
          startTime: "13:00",
          endTime: "14:00",
          volunteers: 6,
        },
      ],
    ],
  },
] as const satisfies readonly Template[];

export type ProjectTemplate = (typeof projectTemplates)[number];

const emptySchedule = JSON.stringify(createEmptySchedule());

export function canApplyProjectTemplate(state: EventFormState) {
  return (
    state.step === 1 &&
    !state.basicInfo.title &&
    (!state.basicInfo.description ||
      state.basicInfo.description === "<p></p>") &&
    state.eventType === "oneTime" &&
    !state.recurrence.enabled &&
    JSON.stringify(state.schedule) === emptySchedule
  );
}

export function applyProjectTemplate(
  state: EventFormState,
  template: ProjectTemplate,
): EventFormState {
  // Guard the reducer as well as the picker. A late click or a second dispatch
  // must never replace an edited schedule or a previous selection.
  if (!canApplyProjectTemplate(state)) return state;
  const schedule = { ...state.schedule };
  switch (template.eventType) {
    case "oneTime":
      schedule.oneTime = { date: "", ...template.shift };
      break;
    case "sameDayMultiArea": {
      const roles = template.roles.map((role) => ({ ...role }));
      schedule.sameDayMultiArea = {
        date: "",
        roles,
        ...calculateOverallTimes(roles),
      };
      break;
    }
    case "multiDay":
      schedule.multiDay = template.days.map((slots) => ({
        date: "",
        slots: slots.map((slot) => ({ ...slot })),
      }));
      break;
  }

  return {
    ...state,
    eventType: template.eventType,
    basicInfo: {
      ...state.basicInfo,
      title: template.title,
      description: `<p>${template.description}</p>`,
    },
    schedule,
  };
}
