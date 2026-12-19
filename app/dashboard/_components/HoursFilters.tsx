"use client";

import {
  createContext,
  useContext,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import type { HistoryFilters } from "@/lib/certificates/history-selection";

export type HourFilterState = HistoryFilters & {
  includeVerified?: boolean;
  includeUnverified?: boolean;
};
type FilterState = [HourFilterState, Dispatch<SetStateAction<HourFilterState>>];
const initial = { search: "" };
const Context = createContext<FilterState | null>(null);

export function HoursFilterProvider({ children }: { children: ReactNode }) {
  const state = useState<HourFilterState>(initial);
  return <Context.Provider value={state}>{children}</Context.Provider>;
}

export function useHoursFilters() {
  const shared = useContext(Context);
  const local = useState<HourFilterState>(initial);
  return shared ?? local;
}

export function HoursFilters({
  state,
  onChange,
}: {
  state: HourFilterState;
  onChange: (next: HourFilterState) => void;
}) {
  const active = Boolean(state.search || state.range?.from);
  return (
    <div className="grid min-w-0 gap-3">
      <div className="grid min-w-0 gap-2 lg:grid-cols-[minmax(0,1fr)_auto]">
        <InputGroup className="min-w-0">
          <InputGroupAddon>
            <Search aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            placeholder="Project, organization or place"
            aria-label="Search volunteer hours"
            value={state.search}
            onChange={(event) =>
              onChange({ ...state, search: event.target.value })
            }
          />
          {state.search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                aria-label="Clear hours search"
                size="icon-xs"
                onClick={() => onChange({ ...state, search: "" })}
              >
                <X aria-hidden="true" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <DateRangePicker
          showQuickSelect
          value={state.range}
          onChange={(range) => onChange({ ...state, range })}
          align="end"
          className="min-w-0"
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground text-sm">
          Search and service dates apply to All hours and Export. Select one day
          or a range.
        </p>
        {active && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => onChange({ ...state, search: "", range: undefined })}
          >
            Clear hours filters
          </Button>
        )}
      </div>
    </div>
  );
}
