import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { ReactNode } from "react";
import { fireEvent, installMinimalDom } from "@/tests/support/minimal-dom";
import type { Locale } from "@/lib/i18n/locale";
import type { ProjectFeedFilterProps, ProjectWithSignups } from "./types";

const { document } = installMinimalDom();
const storage = new Map<string, string>();
const assign = mock((_href: string) => {});
const location = {
  pathname: "",
  search: "?source=test",
  hash: "#open-projects",
  assign,
};
Object.assign(window, {
  location,
  sessionStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  },
});

let inView = false;
let locale: Locale;
let changeLanguage: (target: Locale) => void;
let filters: ProjectFeedFilterProps;
let results: string[];
const inline = ({ children }: { children: ReactNode }) => children;

mock.module("@/lib/i18n/use-locale", () => ({ useLocale: () => locale }));
mock.module("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: inline,
  DropdownMenuTrigger: () => null,
  DropdownMenuContent: inline,
  DropdownMenuRadioGroup: ({
    onValueChange,
  }: {
    onValueChange: typeof changeLanguage;
  }) => {
    changeLanguage = onValueChange;
    return null;
  },
  DropdownMenuRadioItem: () => null,
}));
mock.module("react-intersection-observer", () => ({
  useInView: () => ({ inView }),
}));
mock.module("./ProjectFeedFilters", () => ({
  ProjectFeedFilters: (props: ProjectFeedFilterProps) => {
    filters = props;
    return null;
  },
}));
mock.module("../ProjectViewToggle", () => ({
  ProjectViewToggle: ({ projects }: { projects: ProjectWithSignups[] }) => {
    results = projects.map((project) => project.id);
    return null;
  },
}));
mock.module("../ProjectsMapView", () => ({ ProjectsMapView: () => null }));

const { act, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LanguageSwitcher } =
  await import("@/components/layout/LanguageSwitcher");
const { ProjectsInfiniteScroll } = await import("../ProjectsInfiniteScroll");

const projects = ["2099-03-09", "2099-03-08", "2099-03-07"].map(
  (date, index) => ({
    id: date,
    event_type: "oneTime",
    project_timezone: "America/Los_Angeles",
    schedule: {
      oneTime: {
        date,
        volunteers: 3 - index,
        startTime: "09:00",
        endTime: "11:00",
      },
    },
  }),
);
const requests: URLSearchParams[] = [];
let container: ReturnType<typeof document.createElement>;
let root: ReturnType<typeof createRoot> | undefined;
async function mount(
  next: Locale,
  pathname = (next === "en" ? "" : "/" + next) + "/projects",
  pages: (offset: number) => typeof projects = () => projects,
) {
  if (root) await act(async () => root?.unmount());
  locale = next;
  location.pathname = pathname;
  requests.length = 0;
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: RequestInfo | URL) => {
        requests.push(
          new URL(String(input), "https://example.test").searchParams,
        );
        return Response.json(pages(Number(requests.at(-1)?.get("offset"))));
      },
      { preconnect: () => {} },
    ),
  );
  container = document.createElement("div");
  root = createRoot(container as unknown as Element);
  await act(async () =>
    root?.render(
      <StrictMode>
        <LanguageSwitcher pathname={location.pathname} />
        <ProjectsInfiniteScroll locale={locale} />
      </StrictMode>,
    ),
  );
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  inView = false;
  mock.restore();
  storage.clear();
  assign.mockClear();
});

test("only a language selection transfers the live query, date range and sort to the next guest feed", async () => {
  await mount("en");
  const dateFilter = { from: new Date(2099, 2, 7), to: new Date(2099, 2, 8) };
  await act(async () => {
    filters.setSearchTerm("River & 园");
    filters.setEventTypeFilter("oneTime");
    filters.setDateFilter(dateFilter);
    filters.setDateSort("desc");
  });
  changeLanguage("en");
  expect(assign).not.toHaveBeenCalled();
  expect(storage.size).toBe(0);
  changeLanguage("es");
  expect(assign.mock.calls).toEqual([
    ["/es/projects?source=test#open-projects"],
  ]);

  await mount("es");
  expect(
    requests.map((params) => [params.get("search"), params.get("eventType")]),
  ).toEqual([["River & 园", "oneTime"]]);
  expect(filters).toMatchObject({
    searchTerm: "River & 园",
    debouncedSearchTerm: "River & 园",
    eventTypeFilter: "oneTime",
    dateFilter,
    dateSort: "desc",
    activeFilterCount: 4,
  });
  expect(filters.dateFilterLabel).toContain("7 mar al 8 mar");
  expect(results).toEqual(["2099-03-07", "2099-03-08"]);
  expect(storage.size).toBe(0);

  await act(async () => {
    filters.setDateSort(undefined);
    filters.setVolunteersSort("desc");
  });
  changeLanguage("zh");
  await mount("zh");
  expect(filters.dateFilterLabel).toContain("3月7日至3月8日");
  expect(results).toEqual(["2099-03-08", "2099-03-07"]);
  await mount("zh");
  expect(filters.activeFilterCount).toBe(0);
  expect(requests[0].has("search")).toBe(false);
});

test("the home feed ignores a guest switch and a different language discards it", async () => {
  await mount("es");
  await act(async () => filters.setSearchTerm("River"));
  changeLanguage("en");
  expect(storage.size).toBe(1);
  await mount("en", "/home");
  expect(filters.activeFilterCount).toBe(0);
  await mount("zh");
  expect(filters.activeFilterCount).toBe(0);
  expect(storage.size).toBe(0);
  await mount("en");
  expect(filters.activeFilterCount).toBe(0);
});

test("malformed, expired or invalid filters are consumed without issuing a filtered request", async () => {
  await mount("en");
  await act(async () => filters.setSearchTerm("River"));
  changeLanguage("es");
  const [[key, data]] = storage;
  const snapshot = JSON.parse(data);
  for (const item of [
    "{",
    JSON.stringify({ ...snapshot, savedAt: Date.now() - 65_000 }),
    JSON.stringify({
      ...snapshot,
      dateFilter: { from: "2099-02-31T00:00:00.000Z" },
    }),
    JSON.stringify({ ...snapshot, eventTypeFilter: "unknown" }),
    JSON.stringify({ ...snapshot, dateSort: "wrong" }),
    JSON.stringify({ ...snapshot, searchTerm: "x".repeat(201) }),
  ]) {
    storage.set(key, item);
    await mount("es");
    expect(storage.size).toBe(0);
    expect(filters.activeFilterCount).toBe(0);
    expect(requests[0].has("search")).toBe(false);
  }
});

test("blocked session storage still allows switching and loading projects", async () => {
  const blocked = () => {
    throw new Error("storage unavailable");
  };
  spyOn(window.sessionStorage, "getItem").mockImplementation(blocked);
  spyOn(window.sessionStorage, "setItem").mockImplementation(blocked);
  await mount("en");
  await act(async () => filters.setSearchTerm("River"));
  changeLanguage("es");
  expect(assign).toHaveBeenCalledWith("/es/projects?source=test#open-projects");
  await mount("es");
  expect(filters.activeFilterCount).toBe(0);
  expect(results).toHaveLength(3);
});

test("a restored date can match a project on the next page", async () => {
  await mount("en");
  await act(async () =>
    filters.setDateFilter({
      from: new Date(2099, 2, 7),
      to: new Date(2099, 2, 7),
    }),
  );
  changeLanguage("es");
  await mount("es", "/es/projects", (offset) =>
    offset === 0
      ? Array.from({ length: 20 }, (_, index) => ({
          ...projects[0],
          id: "other-" + index,
        }))
      : [projects[2]],
  );
  expect(requests.map((params) => params.get("offset"))).toEqual(["0", "20"]);
  expect(results).toEqual(["2099-03-07"]);
});

test("a date with no matches cannot cause unbounded automatic requests", async () => {
  await mount("en");
  await act(async () =>
    filters.setDateFilter({
      from: new Date(2099, 2, 7),
      to: new Date(2099, 2, 7),
    }),
  );
  changeLanguage("zh");
  await mount("zh", "/zh/projects", (offset) =>
    Array.from({ length: 20 }, (_, index) => ({
      ...projects[0],
      id: "other-" + (offset + index),
    })),
  );
  expect(requests.map((params) => params.get("offset"))).toEqual([
    "0",
    "20",
    "40",
  ]);
});

test("a visible sentinel stops after two empty pages following a date match", async () => {
  await mount("en");
  await act(async () => filters.setDateFilter({ from: new Date(2099, 2, 7) }));
  changeLanguage("es");
  inView = true;
  await mount("es", "/es/projects", (offset) =>
    offset >= 100
      ? []
      : Array.from({ length: 20 }, (_, index) =>
          offset + index === 20
            ? projects[2]
            : { ...projects[0], id: "other-" + (offset + index) },
        ),
  );
  expect(results).toEqual(["2099-03-07"]);
  expect(requests.map((params) => params.get("offset"))).toEqual([
    "0",
    "20",
    "40",
    "60",
  ]);
  const more = container.find(
    (el) =>
      el.tagName === "BUTTON" && el.textContent === "Cargar más proyectos",
  );
  expect(more).toBeTruthy();
  await act(async () => {
    fireEvent(more!, "click");
  });
  expect(requests.map((params) => params.get("offset"))).toEqual([
    "0",
    "20",
    "40",
    "60",
    "80",
  ]);
});
