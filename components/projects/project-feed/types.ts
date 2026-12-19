import type { Dispatch, SetStateAction } from "react";
import type { DateRange } from "@daypicker/react";
import type { Organization, Project } from "@/types";
import type { ValidProjectView } from "../project-view/types";

export type ProjectWithSignups = Project & {
  signups?: Array<{ status?: string }>;
  slots_filled?: number;
  slots_filled_by_schedule?: Record<string, number>;
  total_confirmed?: number;
  registrations?: unknown[];
  organizations?: Organization;
};

export type ProjectFeedView = ValidProjectView;
export type ProjectFeedSort = "asc" | "desc" | undefined;

export type ProjectFeedFilterProps = {
  searchTerm: string;
  setSearchTerm: Dispatch<SetStateAction<string>>;
  debouncedSearchTerm: string;
  eventTypeFilter?: string;
  setEventTypeFilter: Dispatch<SetStateAction<string | undefined>>;
  dateFilter?: DateRange;
  setDateFilter: Dispatch<SetStateAction<DateRange | undefined>>;
  volunteersSort: ProjectFeedSort;
  setVolunteersSort: Dispatch<SetStateAction<ProjectFeedSort>>;
  dateSort: ProjectFeedSort;
  setDateSort: Dispatch<SetStateAction<ProjectFeedSort>>;
  view: ProjectFeedView;
  setView: (view: ProjectFeedView) => void;
  activeFilterCount: number;
  dateFilterLabel?: string;
  clearAllFilters: () => void;
};
