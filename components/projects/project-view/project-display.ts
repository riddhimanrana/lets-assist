import { format, parse } from "date-fns";

import { discovery } from "@/lib/i18n/discovery";
import { discoveryDate, discoveryDateRange } from "@/lib/i18n/discovery-dates";
import type { Locale } from "@/lib/i18n/locale";

import {
  formatSpotsLeft,
  getProjectRemainingSpots,
} from "@/lib/projects/availability";
import { getProjectStatus } from "@/utils/project";

import type { ProjectWithExtras } from "./types";

const formatTime = (timeString: string, locale: Locale) => {
  try {
    return format(
      parse(timeString, "HH:mm", new Date()),
      locale === "en" ? "h:mm a" : "HH:mm",
    );
  } catch {
    return timeString;
  }
};

const parseLocalDate = (dateString: string) => {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(year, month - 1, day);
};

export const formatSpots = (count: number, locale: Locale = "en") => {
  if (locale === "es") {
    if (count <= 0) return "Sin plazas";
    return count === 1 ? "Queda 1 plaza" : `Quedan ${count} plazas`;
  }
  if (locale === "zh") return count <= 0 ? "名额已满" : `剩余 ${count} 个名额`;
  return formatSpotsLeft(count);
};

export const formatDateDisplay = (
  project: ProjectWithExtras,
  locale: Locale = "en",
) => {
  if (!project.event_type || !project.schedule) return "";

  switch (project.event_type) {
    case "oneTime": {
      const date = project.schedule.oneTime?.date;
      return date ? discoveryDate(parseLocalDate(date), locale) : "";
    }
    case "multiDay": {
      const schedule = project.schedule.multiDay;
      if (!schedule?.length) return "";

      const dates = schedule
        .map((day) => parseLocalDate(day.date))
        .sort((a, b) => a.getTime() - b.getTime());
      if (dates.length > 3) {
        return discoveryDateRange(dates[0], dates.at(-1)!, locale);
      }
      return dates
        .map((date, index) => {
          const previous = dates[index - 1];
          if (locale === "en" && previous?.getMonth() === date.getMonth()) {
            return format(date, "d");
          }
          return discoveryDate(date, locale);
        })
        .join(locale === "zh" ? "、" : ", ");
    }
    case "sameDayMultiArea": {
      const date = project.schedule.sameDayMultiArea?.date;
      return date ? discoveryDate(parseLocalDate(date), locale) : "";
    }
    default:
      return "";
  }
};

export const getEventScheduleSummary = (
  project: ProjectWithExtras,
  locale: Locale = "en",
) => {
  const copy = discovery[locale];
  const separator = locale === "zh" ? "，" : ", ";
  if (!project.event_type || !project.schedule) return copy.unspecified;

  switch (project.event_type) {
    case "oneTime": {
      const schedule = project.schedule.oneTime;
      if (!schedule?.date) return copy.unspecified;

      const date = discoveryDate(parseLocalDate(schedule.date), locale, true);
      const start =
        schedule.startTime && formatTime(schedule.startTime, locale);
      const end = schedule.endTime && formatTime(schedule.endTime, locale);
      if (start && end) return `${date}${separator}${start} - ${end}`;
      if (start) return `${date}${separator}${copy.starts(start)}`;
      if (end) return `${date}${separator}${copy.ends(end)}`;
      return date;
    }
    case "multiDay": {
      const schedule = project.schedule.multiDay;
      if (!schedule?.length) return copy.unspecified;

      const dates = schedule
        .map((day) => parseLocalDate(day.date))
        .sort((a, b) => a.getTime() - b.getTime());
      const range = discoveryDateRange(dates[0], dates.at(-1)!, locale);
      return locale === "zh"
        ? `${copy.days(dates.length)}（${range}）`
        : `${copy.days(dates.length)} (${range})`;
    }
    case "sameDayMultiArea": {
      const schedule = project.schedule.sameDayMultiArea;
      if (!schedule?.date) return copy.unspecified;

      const date = discoveryDate(parseLocalDate(schedule.date), locale, true);
      return `${date}${separator}${copy.roles(schedule.roles.length)}`;
    }
    default:
      return copy.unspecified;
  }
};

export const getRemainingSpots = (project: ProjectWithExtras) =>
  getProjectRemainingSpots(project);

export const isUpcomingProject = (project: ProjectWithExtras) => {
  const status = getProjectStatus(project);
  return status === "upcoming" || status === "in-progress";
};

export const getProjectCreator = (
  project: ProjectWithExtras,
  locale: Locale = "en",
) => {
  const copy = discovery[locale];
  if (project.organization)
    return project.organization.name || copy.organization;
  if (project.organization_id && project.organizations) {
    return project.organizations.name || copy.organization;
  }
  return project.profiles?.full_name || copy.anonymous;
};

export const getCreatorAvatarUrl = (project: ProjectWithExtras) => {
  if (project.organization) return project.organization.logo_url;
  if (project.organization_id && project.organizations) {
    return project.organizations.logo_url;
  }
  return project.profiles?.avatar_url;
};

export const isOrganizationVerified = (project: ProjectWithExtras) => {
  if (project.organization) return project.organization.verified || false;
  if (project.organization_id && project.organizations) {
    return project.organizations.verified || false;
  }
  return false;
};
