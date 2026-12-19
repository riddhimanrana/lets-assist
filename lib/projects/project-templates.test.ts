import { describe, expect, test } from "bun:test";
import {
  createInitialEventFormState,
  eventFormReducer,
} from "@/hooks/use-event-form";
import { canApplyProjectTemplate, projectTemplates } from "./project-templates";

function organizationProject() {
  const state = createInitialEventFormState({
    organizationId: "fictional-chapter",
  });
  state.basicInfo.location = "Volunteer Center";
  state.basicInfo.projectTimezone = "America/Chicago";
  state.signupFormSchema = { version: 1, sections: [] };
  state.pluginData = { selected: true };
  state.outreachAudiences = ["members"];
  return state;
}

describe("project templates", () => {
  for (const template of projectTemplates) {
    test(`${template.eventType} is editable, keeps the publisher and policies, and survives draft restore`, () => {
      const state = organizationProject();
      const before = structuredClone(state);
      const next = eventFormReducer(state, {
        type: "APPLY_TEMPLATE",
        payload: template,
      });
      expect(state).toEqual(before);
      expect(next).toEqual({
        ...before,
        eventType: template.eventType,
        basicInfo: {
          ...before.basicInfo,
          title: template.title,
          description: `<p>${template.description}</p>`,
        },
        schedule: {
          ...before.schedule,
          [template.eventType]: expect.anything(),
        },
      });
      expect(next.visibility).toBe("unlisted");
      expect(
        createInitialEventFormState({
          draft: JSON.parse(JSON.stringify(next)),
        }),
      ).toEqual(next);
      expect(
        eventFormReducer(next, {
          type: "APPLY_TEMPLATE",
          payload: projectTemplates[0],
        }),
      ).toBe(next);
      switch (template.eventType) {
        case "oneTime":
          expect(next.schedule.oneTime).toEqual({
            date: "",
            ...template.shift,
          });
          break;
        case "multiDay":
          expect(next.schedule.multiDay).toEqual(
            template.days.map((slots) => ({ date: "", slots: [...slots] })),
          );
          expect(next.schedule.multiDay[0].slots[0]).not.toBe(
            template.days[0][0],
          );
          break;
        case "sameDayMultiArea":
          expect(next.schedule.sameDayMultiArea).toEqual({
            date: "",
            roles: [...template.roles],
            overallStart: "08:00",
            overallEnd: "12:00",
          });
          expect(next.schedule.sameDayMultiArea.roles[0]).not.toBe(
            template.roles[0],
          );
          break;
      }
    });
  }

  test("an edit on any schedule, title, description, recurrence, or other step prevents replacement", () => {
    const state = organizationProject();
    for (const update of [
      { type: "NEXT_STEP" },
      {
        type: "UPDATE_BASIC_INFO",
        payload: { field: "title", value: "My event" },
      },
      {
        type: "UPDATE_BASIC_INFO",
        payload: { field: "description", value: "<p>In progress</p>" },
      },
      { type: "UPDATE_RECURRENCE", payload: { field: "enabled", value: true } },
      { type: "SET_EVENT_TYPE", payload: "sameDayMultiArea" },
      {
        type: "UPDATE_ONE_TIME_SCHEDULE",
        payload: { field: "volunteers", value: 2 },
      },
      { type: "ADD_MULTI_DAY_EVENT" },
      { type: "ADD_ROLE" },
    ] as const) {
      const edited = eventFormReducer(state, update);
      expect(canApplyProjectTemplate(edited)).toBe(false);
      expect(
        eventFormReducer(edited, {
          type: "APPLY_TEMPLATE",
          payload: projectTemplates[2],
        }),
      ).toBe(edited);
    }
  });
});
