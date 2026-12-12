"use client";

import { useReducer, Reducer } from "react";
import {
  EventType,
  VerificationMethod,
  ProjectVisibility,
  RecurrenceFrequency,
  RecurrenceEndType,
  RecurrenceWeekday,
  LocationData,
} from "@/types";
import { DetectedPdfField } from "@/lib/waiver/pdf-field-detect";
import { WaiverDefinitionInput } from "@/components/waiver/WaiverBuilderDialog";
import type { FormSchema } from "@/lib/forms/engine";
import {
  projectEmailAudiences,
  type ProjectEmailAudience,
} from "@/lib/projects/outreach";

// --- Helper Functions ---

// Helper to convert HH:MM time string to minutes since midnight
const timeToMinutes = (timeStr: string): number => {
  if (!timeStr || !timeStr.includes(":")) return -1; // Return invalid value if format is wrong
  const [hours, minutes] = timeStr.split(":").map(Number);
  if (isNaN(hours) || isNaN(minutes)) return -1;
  return hours * 60 + minutes;
};

// Helper to convert minutes since midnight back to HH:MM string
const minutesToTime = (minutes: number): string => {
  if (minutes < 0 || minutes >= 24 * 60) return "00:00"; // Handle invalid input
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hours.toString().padStart(2, "0")}:${mins.toString().padStart(2, "0")}`;
};

// Helper to calculate overall start/end times based on roles
const calculateOverallTimes = (
  roles: EventFormState["schedule"]["sameDayMultiArea"]["roles"],
) => {
  if (!roles || roles.length === 0) {
    return { overallStart: "09:00", overallEnd: "17:00" }; // Default if no roles
  }

  let minStart = Infinity;
  let maxEnd = -Infinity;

  roles.forEach((role) => {
    const startMins = timeToMinutes(role.startTime);
    const endMins = timeToMinutes(role.endTime);

    if (startMins !== -1 && startMins < minStart) {
      minStart = startMins;
    }
    if (endMins !== -1 && endMins > maxEnd) {
      maxEnd = endMins;
    }
  });

  // If no valid times found, return default
  if (minStart === Infinity || maxEnd === -Infinity) {
    return { overallStart: "09:00", overallEnd: "17:00" };
  }

  return {
    overallStart: minutesToTime(minStart),
    overallEnd: minutesToTime(maxEnd),
  };
};

// --- State Interface and Action Types ---

export interface EventFormState {
  step: number;
  eventType: EventType;
  basicInfo: {
    title: string;
    location: string;
    locationData?: LocationData;
    description: string;
    organizationId: string | null;
    projectTimezone?: string;
  };
  schedule: {
    oneTime: {
      date: string;
      startTime: string;
      endTime: string;
      volunteers: number;
    };
    multiDay: {
      date: string;
      slots: {
        name: string;
        startTime: string;
        endTime: string;
        volunteers: number;
      }[];
    }[];
    sameDayMultiArea: {
      date: string;
      overallStart: string;
      overallEnd: string;
      roles: {
        name: string;
        startTime: string;
        endTime: string;
        volunteers: number;
      }[];
    };
  };
  verificationMethod: VerificationMethod;
  requireLogin: boolean;
  visibility: ProjectVisibility;
  restrictToOrgDomains: boolean;
  enableVolunteerComments: boolean;
  showAttendeesPublicly: boolean;
  outreachAudiences?: ProjectEmailAudience[];
  waiverRequired: boolean;
  waiverAllowUpload: boolean;
  waiverDisableEsignature: boolean;
  waiverPdfFile: File | null;
  waiverPdfUrl: string | null;
  waiverPdfValidation: {
    hasSignatureFields: boolean;
    warnings: string[];
  } | null;
  waiverDefinition: WaiverDefinitionInput | null;
  detectedFields: DetectedPdfField[] | null;
  recurrence: {
    enabled: boolean;
    frequency: RecurrenceFrequency;
    interval: number;
    endType: RecurrenceEndType;
    endDate?: string;
    endOccurrences?: number;
    weekdays: RecurrenceWeekday[];
  };
  signupFormSchema: FormSchema | null;
  pluginData: Record<string, unknown>;
}

type EventFormAction =
  | { type: "NEXT_STEP" }
  | { type: "PREV_STEP" }
  | { type: "SET_EVENT_TYPE"; payload: EventType }
  | {
      type: "UPDATE_BASIC_INFO";
      payload: {
        field: string;
        value: string | number | boolean | LocationData | null | undefined;
      };
    }
  | { type: "UPDATE_SIGNUP_FORM_SCHEMA"; payload: FormSchema | null }
  | { type: "UPDATE_PLUGIN_DATA"; payload: { field: string; value: unknown } }
  | {
      type: "UPDATE_ONE_TIME_SCHEDULE";
      payload: { field: string; value: string | number };
    }
  | {
      type: "UPDATE_MULTI_DAY_SCHEDULE";
      payload: {
        dayIndex: number;
        field: string;
        value: string | number;
        slotIndex?: number;
      };
    }
  | {
      type: "UPDATE_MULTI_ROLE_SCHEDULE";
      payload: { field: string; value: string | number; roleIndex?: number };
    }
  | { type: "ADD_MULTI_DAY_SLOT"; payload: { dayIndex: number } }
  | { type: "ADD_MULTI_DAY_EVENT" }
  | { type: "ADD_ROLE" }
  | { type: "UPDATE_VERIFICATION_METHOD"; payload: VerificationMethod }
  | { type: "UPDATE_REQUIRE_LOGIN"; payload: boolean }
  | { type: "UPDATE_VISIBILITY"; payload: ProjectVisibility }
  | { type: "UPDATE_RESTRICT_TO_ORG_DOMAINS"; payload: boolean }
  | { type: "UPDATE_ENABLE_VOLUNTEER_COMMENTS"; payload: boolean }
  | { type: "UPDATE_SHOW_ATTENDEES_PUBLICLY"; payload: boolean }
  | { type: "UPDATE_OUTREACH_AUDIENCES"; payload: ProjectEmailAudience[] }
  | { type: "UPDATE_WAIVER_REQUIRED"; payload: boolean }
  | { type: "UPDATE_WAIVER_ALLOW_UPLOAD"; payload: boolean }
  | { type: "UPDATE_WAIVER_DISABLE_ESIGNATURE"; payload: boolean }
  | { type: "UPDATE_WAIVER_PDF_FILE"; payload: File | null }
  | { type: "UPDATE_WAIVER_PDF_URL"; payload: string | null }
  | {
      type: "UPDATE_WAIVER_PDF_VALIDATION";
      payload: { hasSignatureFields: boolean; warnings: string[] } | null;
    }
  | { type: "UPDATE_WAIVER_DEFINITION"; payload: WaiverDefinitionInput | null }
  | { type: "UPDATE_DETECTED_FIELDS"; payload: DetectedPdfField[] | null }
  | { type: "CLEAR_WAIVER_PDF" }
  | {
      type: "UPDATE_RECURRENCE";
      payload: {
        field: keyof EventFormState["recurrence"];
        value: EventFormState["recurrence"][keyof EventFormState["recurrence"]];
      };
    }
  | { type: "REMOVE_DAY"; payload: { dayIndex: number } }
  | { type: "REMOVE_SLOT"; payload: { dayIndex: number; slotIndex: number } }
  | { type: "REMOVE_ROLE"; payload: { roleIndex: number } }
  | { type: "LOAD_DRAFT"; payload: Partial<EventFormState> };

const defaultMultiRoleEvent = {
  name: "",
  startTime: "14:00",
  endTime: "16:00",
  volunteers: 0,
};

const defaultMultiDaySlot = {
  name: "",
  startTime: "09:00",
  endTime: "17:00",
  volunteers: 0,
};

const initialState: EventFormState = {
  step: 1,
  eventType: "oneTime",
  basicInfo: {
    title: "",
    location: "",
    locationData: undefined,
    description: "",
    organizationId: null,
  },
  schedule: {
    oneTime: {
      date: "",
      startTime: "09:00",
      endTime: "17:00",
      volunteers: 0,
    },
    multiDay: [
      {
        date: "",
        slots: [{ ...defaultMultiDaySlot }],
      },
    ],
    sameDayMultiArea: {
      date: "",
      overallStart: "09:00",
      overallEnd: "17:00",
      roles: [
        {
          name: "",
          startTime: "09:00",
          endTime: "17:00",
          volunteers: 0,
        },
      ],
    },
  },
  verificationMethod: "qr-code",
  requireLogin: true,
  visibility: "unlisted",
  restrictToOrgDomains: false,
  enableVolunteerComments: false,
  showAttendeesPublicly: false,
  waiverRequired: false,
  waiverAllowUpload: true,
  waiverDisableEsignature: false,
  waiverPdfFile: null,
  waiverPdfUrl: null,
  waiverPdfValidation: null,
  waiverDefinition: null,
  detectedFields: null,
  recurrence: {
    enabled: false,
    frequency: "weekly",
    interval: 1,
    endType: "never",
    endDate: undefined,
    endOccurrences: undefined,
    weekdays: [],
  },
  signupFormSchema: null,
  pluginData: {},
};

export const eventFormReducer: Reducer<EventFormState, EventFormAction> = (
  state,
  action,
) => {
  switch (action.type) {
    case "NEXT_STEP":
      return {
        ...state,
        step: state.step + 1,
      };
    case "PREV_STEP":
      return {
        ...state,
        step: state.step - 1,
      };
    case "SET_EVENT_TYPE":
      return {
        ...state,
        eventType: action.payload,
        recurrence:
          action.payload === "multiDay"
            ? { ...state.recurrence, enabled: false }
            : state.recurrence,
      };
    case "UPDATE_BASIC_INFO":
      return {
        ...state,
        ...(action.payload.field === "organizationId" &&
        action.payload.value !== state.basicInfo.organizationId
          ? { outreachAudiences: [] }
          : {}),
        basicInfo: {
          ...state.basicInfo,
          [action.payload.field]: action.payload.value,
        },
      };
    case "UPDATE_OUTREACH_AUDIENCES":
      return { ...state, outreachAudiences: action.payload };
    case "UPDATE_SIGNUP_FORM_SCHEMA":
      return {
        ...state,
        signupFormSchema: action.payload,
      };
    case "UPDATE_PLUGIN_DATA":
      return {
        ...state,
        pluginData: {
          ...state.pluginData,
          [action.payload.field]: action.payload.value,
        },
      };
    case "UPDATE_ONE_TIME_SCHEDULE":
      return {
        ...state,
        schedule: {
          ...state.schedule,
          oneTime: {
            ...state.schedule.oneTime,
            [action.payload.field]: action.payload.value,
          },
        },
      };
    case "UPDATE_MULTI_DAY_SCHEDULE": {
      const { dayIndex, field, value, slotIndex } = action.payload;
      const updatedMultiDay = [...state.schedule.multiDay];

      // Deep clone to avoid mutation
      const updatedDay = { ...updatedMultiDay[dayIndex] };

      // Ensure slots is always an array
      if (!Array.isArray(updatedDay.slots)) {
        updatedDay.slots = [{ ...defaultMultiDaySlot }];
      }

      if (slotIndex !== undefined) {
        // Update a slot field
        const updatedSlots = [...updatedDay.slots];
        // Ensure the slot exists
        if (!updatedSlots[slotIndex]) {
          updatedSlots[slotIndex] = { ...defaultMultiDaySlot };
        }
        updatedSlots[slotIndex] = {
          ...updatedSlots[slotIndex],
          [field]: value,
        };
        updatedDay.slots = updatedSlots;
      } else {
        // Update a day field directly
        if (field === "date") {
          updatedDay.date = String(value);
        }
      }

      updatedMultiDay[dayIndex] = updatedDay;

      return {
        ...state,
        schedule: {
          ...state.schedule,
          multiDay: updatedMultiDay,
        },
      };
    }
    case "UPDATE_MULTI_ROLE_SCHEDULE": {
      const { field, value, roleIndex } = action.payload;
      const updatedRoles = [...state.schedule.sameDayMultiArea.roles];
      let updatedSameDayMultiArea = { ...state.schedule.sameDayMultiArea };

      if (roleIndex !== undefined) {
        // Update a specific role
        updatedRoles[roleIndex] = {
          ...updatedRoles[roleIndex],
          [field]: value,
        };
        updatedSameDayMultiArea.roles = updatedRoles;

        // Recalculate overall times if a role's time changed
        if (field === "startTime" || field === "endTime") {
          const { overallStart, overallEnd } =
            calculateOverallTimes(updatedRoles);
          updatedSameDayMultiArea.overallStart = overallStart;
          updatedSameDayMultiArea.overallEnd = overallEnd;
        }
      } else {
        // Update a day-level field (like overallStart, overallEnd, date)
        updatedSameDayMultiArea = {
          ...updatedSameDayMultiArea,
          [field]: value,
        };
      }

      return {
        ...state,
        schedule: {
          ...state.schedule,
          sameDayMultiArea: updatedSameDayMultiArea,
        },
      };
    }
    case "ADD_MULTI_DAY_SLOT": {
      const { dayIndex } = action.payload;
      const updatedMultiDay = [...state.schedule.multiDay];
      // Deep clone day to avoid mutation
      const updatedDay = { ...updatedMultiDay[dayIndex] };
      // Add a new slot to this day
      updatedDay.slots = [...updatedDay.slots, { ...defaultMultiDaySlot }];
      // Update the day in the array
      updatedMultiDay[dayIndex] = updatedDay;

      return {
        ...state,
        schedule: {
          ...state.schedule,
          multiDay: updatedMultiDay,
        },
      };
    }
    case "ADD_MULTI_DAY_EVENT": {
      return {
        ...state,
        schedule: {
          ...state.schedule,
          multiDay: [
            ...state.schedule.multiDay,
            {
              date: "",
              slots: [{ ...defaultMultiDaySlot }],
            },
          ],
        },
      };
    }
    case "ADD_ROLE": {
      const updatedRoles = [
        ...state.schedule.sameDayMultiArea.roles,
        { ...defaultMultiRoleEvent },
      ];
      // Recalculate overall times after adding a role
      const { overallStart, overallEnd } = calculateOverallTimes(updatedRoles);

      return {
        ...state,
        schedule: {
          ...state.schedule,
          sameDayMultiArea: {
            ...state.schedule.sameDayMultiArea,
            roles: updatedRoles,
            overallStart, // Update overall times
            overallEnd, // Update overall times
          },
        },
      };
    }
    case "UPDATE_VERIFICATION_METHOD": {
      return {
        ...state,
        verificationMethod: action.payload,
        requireLogin:
          action.payload === "signup-only" ? false : state.requireLogin,
      };
    }
    case "UPDATE_REQUIRE_LOGIN": {
      return {
        ...state,
        requireLogin:
          state.verificationMethod === "signup-only" ? false : action.payload,
      };
    }
    case "UPDATE_VISIBILITY": {
      return {
        ...state,
        visibility: action.payload,
      };
    }
    case "UPDATE_RESTRICT_TO_ORG_DOMAINS": {
      return {
        ...state,
        restrictToOrgDomains: action.payload,
      };
    }
    case "UPDATE_ENABLE_VOLUNTEER_COMMENTS": {
      return {
        ...state,
        enableVolunteerComments: action.payload,
      };
    }
    case "UPDATE_SHOW_ATTENDEES_PUBLICLY": {
      return {
        ...state,
        showAttendeesPublicly: action.payload,
      };
    }
    case "UPDATE_WAIVER_REQUIRED": {
      return {
        ...state,
        waiverRequired: action.payload,
      };
    }
    case "UPDATE_WAIVER_ALLOW_UPLOAD": {
      return {
        ...state,
        waiverAllowUpload: action.payload,
      };
    }
    case "UPDATE_WAIVER_DISABLE_ESIGNATURE": {
      return {
        ...state,
        waiverDisableEsignature: action.payload,
      };
    }
    case "UPDATE_WAIVER_PDF_FILE": {
      return {
        ...state,
        waiverPdfFile: action.payload,
      };
    }
    case "UPDATE_WAIVER_PDF_URL": {
      return {
        ...state,
        waiverPdfUrl: action.payload,
      };
    }
    case "UPDATE_WAIVER_PDF_VALIDATION": {
      return {
        ...state,
        waiverPdfValidation: action.payload,
      };
    }
    case "UPDATE_WAIVER_DEFINITION": {
      return {
        ...state,
        waiverDefinition: action.payload,
      };
    }
    case "UPDATE_DETECTED_FIELDS": {
      return {
        ...state,
        detectedFields: action.payload,
      };
    }
    case "CLEAR_WAIVER_PDF": {
      return {
        ...state,
        waiverPdfFile: null,
        waiverPdfUrl: null,
        waiverPdfValidation: null,
        waiverDefinition: null,
        detectedFields: null,
      };
    }
    case "UPDATE_RECURRENCE": {
      const { field, value } = action.payload;
      // A multi-day project cannot repeat, whoever asks: the toggle, a
      // restored draft, or the AI auto-fill that runs after the event type
      // was set.
      if (field === "enabled" && value && state.eventType === "multiDay") {
        return state;
      }
      return {
        ...state,
        recurrence: {
          ...state.recurrence,
          [field]: value,
        },
      };
    }
    case "REMOVE_DAY": {
      const { dayIndex } = action.payload;
      // Make a copy of the multi-day array
      const updatedMultiDay = [...state.schedule.multiDay];
      // Remove the day at the specified index
      updatedMultiDay.splice(dayIndex, 1);

      return {
        ...state,
        schedule: {
          ...state.schedule,
          multiDay: updatedMultiDay,
        },
      };
    }
    case "REMOVE_SLOT": {
      const { dayIndex, slotIndex } = action.payload;
      // Make a deep copy to avoid mutations
      const updatedMultiDay = [...state.schedule.multiDay];
      const updatedDay = { ...updatedMultiDay[dayIndex] };
      const updatedSlots = [...updatedDay.slots];

      // Remove the slot at the specified index
      updatedSlots.splice(slotIndex, 1);
      updatedDay.slots = updatedSlots;
      updatedMultiDay[dayIndex] = updatedDay;

      return {
        ...state,
        schedule: {
          ...state.schedule,
          multiDay: updatedMultiDay,
        },
      };
    }
    case "REMOVE_ROLE": {
      const { roleIndex } = action.payload;
      const updatedRoles = [...state.schedule.sameDayMultiArea.roles];
      updatedRoles.splice(roleIndex, 1);

      // Recalculate overall times after removing a role
      const { overallStart, overallEnd } = calculateOverallTimes(updatedRoles);

      return {
        ...state,
        schedule: {
          ...state.schedule,
          sameDayMultiArea: {
            ...state.schedule.sameDayMultiArea,
            roles: updatedRoles,
            overallStart, // Update overall times
            overallEnd, // Update overall times
          },
        },
      };
    }
    case "LOAD_DRAFT": {
      const payload = action.payload;
      const normalizedMultiDay = payload.schedule?.multiDay
        ? payload.schedule.multiDay.map((day) => ({
            ...day,
            slots: day.slots.map((slot) => ({
              ...defaultMultiDaySlot,
              ...slot,
              name: slot.name ?? "",
            })),
          }))
        : state.schedule.multiDay;

      return {
        ...state,
        ...payload,
        outreachAudiences: projectEmailAudiences(payload.outreachAudiences),
        basicInfo: {
          ...state.basicInfo,
          ...(payload.basicInfo ?? {}),
        },
        schedule: {
          ...state.schedule,
          ...(payload.schedule ?? {}),
          oneTime: {
            ...state.schedule.oneTime,
            ...(payload.schedule?.oneTime ?? {}),
          },
          multiDay: normalizedMultiDay,
          sameDayMultiArea: {
            ...state.schedule.sameDayMultiArea,
            ...(payload.schedule?.sameDayMultiArea ?? {}),
            roles:
              payload.schedule?.sameDayMultiArea?.roles ??
              state.schedule.sameDayMultiArea.roles,
          },
        },
        recurrence: {
          ...state.recurrence,
          ...(payload.recurrence ?? {}),
          ...((payload.eventType ?? state.eventType) === "multiDay"
            ? { enabled: false }
            : {}),
        },
        requireLogin:
          payload.verificationMethod === "signup-only"
            ? false
            : (payload.requireLogin ?? state.requireLogin),
        // Drafts intentionally never restore uploaded waiver files/URLs.
        // We keep waiver configuration data, but users must re-upload the PDF.
        waiverPdfFile: null,
        waiverPdfUrl: null,
        waiverPdfValidation: null,
      };
    }
    default:
      return state;
  }
};

// --- Hook Export ---

type EventFormInitialInput = {
  draft?: Partial<EventFormState>;
  organizationId?: string;
};

export function createInitialEventFormState({
  draft,
  organizationId,
}: EventFormInitialInput = {}): EventFormState {
  const state = structuredClone(initialState);
  if (draft)
    return eventFormReducer(state, { type: "LOAD_DRAFT", payload: draft });
  return {
    ...state,
    basicInfo: { ...state.basicInfo, organizationId: organizationId ?? null },
  };
}

export const useEventForm = (input: EventFormInitialInput = {}) => {
  const [state, dispatch] = useReducer(
    eventFormReducer,
    input,
    createInitialEventFormState,
  );

  const nextStep = () => dispatch({ type: "NEXT_STEP" });
  const prevStep = () => dispatch({ type: "PREV_STEP" });

  const setEventType = (eventType: EventType) =>
    dispatch({ type: "SET_EVENT_TYPE", payload: eventType });

  const updateBasicInfo = (
    field: string,
    value: string | number | boolean | LocationData | null | undefined,
  ) => dispatch({ type: "UPDATE_BASIC_INFO", payload: { field, value } });

  const updateSignupFormSchema = (schema: FormSchema | null) =>
    dispatch({ type: "UPDATE_SIGNUP_FORM_SCHEMA", payload: schema });

  const updatePluginData = (field: string, value: unknown) =>
    dispatch({ type: "UPDATE_PLUGIN_DATA", payload: { field, value } });

  const updateOneTimeSchedule = (field: string, value: string | number) =>
    dispatch({ type: "UPDATE_ONE_TIME_SCHEDULE", payload: { field, value } });

  const updateMultiDaySchedule = (
    dayIndex: number,
    field: string,
    value: string | number,
    slotIndex?: number,
  ) =>
    dispatch({
      type: "UPDATE_MULTI_DAY_SCHEDULE",
      payload: { dayIndex, field, value, slotIndex },
    });

  const updateMultiRoleSchedule = (
    field: string,
    value: string | number,
    roleIndex?: number,
  ) =>
    dispatch({
      type: "UPDATE_MULTI_ROLE_SCHEDULE",
      payload: { field, value, roleIndex },
    });

  const addMultiDaySlot = (dayIndex: number) =>
    dispatch({ type: "ADD_MULTI_DAY_SLOT", payload: { dayIndex } });

  const addMultiDayEvent = () => dispatch({ type: "ADD_MULTI_DAY_EVENT" });

  const addRole = () => dispatch({ type: "ADD_ROLE" });

  const updateVerificationMethod = (method: VerificationMethod) =>
    dispatch({ type: "UPDATE_VERIFICATION_METHOD", payload: method });

  const updateRequireLogin = (requireLogin: boolean) =>
    dispatch({ type: "UPDATE_REQUIRE_LOGIN", payload: requireLogin });

  const updateVisibility = (visibility: ProjectVisibility) =>
    dispatch({ type: "UPDATE_VISIBILITY", payload: visibility });

  const updateRestrictToOrgDomains = (restrict: boolean) =>
    dispatch({ type: "UPDATE_RESTRICT_TO_ORG_DOMAINS", payload: restrict });

  const updateEnableVolunteerComments = (enabled: boolean) =>
    dispatch({ type: "UPDATE_ENABLE_VOLUNTEER_COMMENTS", payload: enabled });

  const updateShowAttendeesPublicly = (enabled: boolean) =>
    dispatch({ type: "UPDATE_SHOW_ATTENDEES_PUBLICLY", payload: enabled });

  const updateWaiverRequired = (enabled: boolean) =>
    dispatch({ type: "UPDATE_WAIVER_REQUIRED", payload: enabled });

  const updateWaiverAllowUpload = (enabled: boolean) =>
    dispatch({ type: "UPDATE_WAIVER_ALLOW_UPLOAD", payload: enabled });

  const updateWaiverDisableEsignature = (disabled: boolean) =>
    dispatch({ type: "UPDATE_WAIVER_DISABLE_ESIGNATURE", payload: disabled });

  const updateWaiverPdfFile = (file: File | null) =>
    dispatch({ type: "UPDATE_WAIVER_PDF_FILE", payload: file });

  const updateWaiverPdfUrl = (url: string | null) =>
    dispatch({ type: "UPDATE_WAIVER_PDF_URL", payload: url });

  const updateWaiverPdfValidation = (
    validation: { hasSignatureFields: boolean; warnings: string[] } | null,
  ) => dispatch({ type: "UPDATE_WAIVER_PDF_VALIDATION", payload: validation });

  const updateWaiverDefinition = (definition: WaiverDefinitionInput | null) =>
    dispatch({ type: "UPDATE_WAIVER_DEFINITION", payload: definition });

  const updateDetectedFields = (fields: DetectedPdfField[] | null) =>
    dispatch({ type: "UPDATE_DETECTED_FIELDS", payload: fields });

  const clearWaiverPdf = () => dispatch({ type: "CLEAR_WAIVER_PDF" });

  const updateRecurrence = (
    field: keyof EventFormState["recurrence"],
    value: EventFormState["recurrence"][keyof EventFormState["recurrence"]],
  ) => dispatch({ type: "UPDATE_RECURRENCE", payload: { field, value } });

  const removeDay = (dayIndex: number) =>
    dispatch({ type: "REMOVE_DAY", payload: { dayIndex } });

  const removeSlot = (dayIndex: number, slotIndex: number) =>
    dispatch({ type: "REMOVE_SLOT", payload: { dayIndex, slotIndex } });

  const removeRole = (roleIndex: number) =>
    dispatch({ type: "REMOVE_ROLE", payload: { roleIndex } });

  const loadDraftState = (draftData: Partial<EventFormState>) =>
    dispatch({ type: "LOAD_DRAFT", payload: draftData });

  return {
    state,
    nextStep,
    prevStep,
    setEventType,
    updateBasicInfo,
    updateOutreachAudiences: (audiences: ProjectEmailAudience[]) =>
      dispatch({ type: "UPDATE_OUTREACH_AUDIENCES", payload: audiences }),
    updateSignupFormSchema,
    updatePluginData,
    updateOneTimeSchedule,
    updateMultiDaySchedule,
    updateMultiRoleSchedule,
    addMultiDaySlot,
    addMultiDayEvent,
    addRole,
    updateVerificationMethod,
    updateRequireLogin,
    updateVisibility,
    updateRestrictToOrgDomains,
    updateEnableVolunteerComments,
    updateShowAttendeesPublicly,
    updateWaiverRequired,
    updateWaiverAllowUpload,
    updateWaiverDisableEsignature,
    updateWaiverPdfFile,
    updateWaiverPdfUrl,
    updateWaiverPdfValidation,
    updateWaiverDefinition,
    updateDetectedFields,
    clearWaiverPdf,
    updateRecurrence,
    removeDay,
    removeSlot,
    removeRole,
    loadDraftState,
  };
};
