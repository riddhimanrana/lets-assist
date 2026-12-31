import { expect, test } from "bun:test";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ProjectMapInfoWindow } from "../map/ProjectMapInfoWindow";
import { projectSearchLimit } from "@/lib/projects/discovery-constraints";
import { ProjectViewToggle } from "../ProjectViewToggle";
import {
  formatDateDisplay,
  formatSpots,
  getEventScheduleSummary,
} from "../project-view/project-display";
import {
  formatFeedDateRange,
  ProjectFeedDatePicker,
} from "./ProjectFeedDatePicker";
import { ProjectFeedFilterMenu } from "./ProjectFeedFilterMenu";
import { ProjectFeedFilters } from "./ProjectFeedFilters";
import { ProjectFeedMessage } from "./ProjectFeedMessage";
import { filterAndSortProjects } from "./project-feed-filtering";
import type { ProjectFeedFilterProps, ProjectWithSignups } from "./types";

const project: ProjectWithSignups = {
  id: "garden",
  title: "River Garden",
  description: "Community planting",
  location: "North Gate",
  event_type: "oneTime",
  schedule: {
    oneTime: {
      date: "2099-03-07",
      startTime: "13:00",
      endTime: "15:30",
      volunteers: 3,
    },
  },
  project_timezone: "America/Los_Angeles",
  verification_method: "manual",
  require_login: false,
  creator_id: "host",
  status: "upcoming",
  visibility: "public",
  pause_signups: false,
  created_at: "2026-01-01",
  signups: [{ status: "pending" }, { status: "approved" }],
};

const noop = () => {};
const filters: ProjectFeedFilterProps = {
  searchTerm: "River",
  debouncedSearchTerm: "River",
  eventTypeFilter: "multiDay",
  dateSort: "desc",
  volunteersSort: undefined,
  view: "card",
  activeFilterCount: 3,
  setSearchTerm: noop,
  setEventTypeFilter: noop,
  setDateFilter: noop,
  setDateSort: noop,
  setVolunteersSort: noop,
  setView: noop,
  clearAllFilters: noop,
};

test("both filter toolbars and removable filters use the selected language", () => {
  const es = renderToStaticMarkup(
    <ProjectFeedFilters {...filters} locale="es" />,
  );
  expect(es.match(/aria-label="Buscar proyectos"/g)).toHaveLength(2);
  expect(es.match(/aria-label="Elegir intervalo de fechas"/g)).toHaveLength(2);
  expect(es.match(/aria-label="Vista de mapa"/g)).toHaveLength(2);
  expect(es).toContain('aria-label="3 filtros aplicados"');
  expect(es).toContain('aria-label="Quitar filtro: Actividad de varios días"');
  expect(es).toContain(
    'aria-label="Quitar filtro: Fechas más próximas primero"',
  );
  expect(es).toContain('aria-label="Borrar búsqueda"');
  expect(es).toContain('value="River"');
  expect(es).not.toContain("Remove filter");

  const zh = renderToStaticMarkup(
    <ProjectFeedFilters {...filters} locale="zh" />,
  );
  expect(zh.match(/aria-label="搜索项目"/g)).toHaveLength(2);
  expect(zh.split('maxLength="' + projectSearchLimit + '"')).toHaveLength(3);
  expect(zh.match(/aria-label="选择日期范围"/g)).toHaveLength(2);
  expect(zh.match(/aria-label="表格视图"/g)).toHaveLength(2);
  expect(zh).toContain('aria-label="移除筛选条件：多日活动"');
  expect(zh).toContain('aria-label="已应用 3 个筛选条件"');
  expect(zh).toContain("全部清除");
  expect(zh).not.toContain("Search projects");

  const en = renderToStaticMarkup(<ProjectFeedFilters {...filters} />);
  expect(en).toContain('aria-label="Search projects"');
  expect(en).toContain("Remove filter: Multi-day event");
});

function elements(value: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!isValidElement<Record<string, unknown>>(value)) return [];
  return [value, ...elements(value.props.children)];
}

test("translated options keep API event types and mutually exclusive sort values", () => {
  const changes: unknown[] = [];
  const menu = ProjectFeedFilterMenu({
    ...filters,
    locale: "zh",
    idPrefix: "test",
    setEventTypeFilter: (value) => changes.push(["type", value]),
    setDateSort: (value) => changes.push(["date", value]),
    setVolunteersSort: (value) => changes.push(["volunteers", value]),
  });
  const nodes = elements(menu);
  const selectors = nodes.filter(
    (node) => typeof node.props.onValueChange === "function",
  );
  const change = (index: number, text: string) => {
    const selector = selectors[index];
    const option = elements(selector).find(
      (node) =>
        node.props.children === text && typeof node.props.value === "string",
    );
    expect(option).toBeDefined();
    (selector.props.onValueChange as (value: unknown) => void)(
      option!.props.value,
    );
  };
  change(0, "多岗位活动");
  change(0, "全部类型");
  change(1, "日期由近到远");
  change(2, "所需人数由少到多");
  expect(changes).toEqual([
    ["type", "sameDayMultiArea"],
    ["type", undefined],
    ["date", "desc"],
    ["volunteers", undefined],
    ["volunteers", "asc"],
    ["date", undefined],
  ]);
});

test("the date filter and sort use calendar dates and capacity, independent of translated labels", () => {
  const range = { from: new Date(2099, 2, 7), to: new Date(2099, 2, 8) };
  const later = {
    ...project,
    id: "later",
    schedule: {
      oneTime: {
        ...project.schedule.oneTime!,
        date: "2099-03-08",
        volunteers: 6,
      },
    },
  };
  const projects = [
    later,
    project,
    {
      ...project,
      id: "full",
      signups: [
        { status: "approved" },
        { status: "approved" },
        { status: "pending" },
      ],
    },
  ];
  const filter = (
    options: Partial<Parameters<typeof filterAndSortProjects>[0]>,
  ) =>
    filterAndSortProjects({
      projects,
      volunteersSort: undefined,
      dateSort: undefined,
      ...options,
    }).map((item) => item.id);
  expect(filter({ dateFilter: range, dateSort: "desc" })).toEqual([
    "garden",
    "later",
  ]);
  expect(filter({ dateFilter: { from: range.from } })).toEqual(["garden"]);
  expect(filter({ volunteersSort: "desc" })).toEqual(["later", "garden"]);
  expect(formatFeedDateRange(range, "es")).toContain("7 mar al 8 mar");
  expect(formatFeedDateRange(range, "zh")).toContain("3月7日至3月8日");
  const acrossYears = {
    from: new Date(2099, 11, 31),
    to: new Date(2100, 0, 1),
  };
  for (const locale of ["en", "es", "zh"] as const) {
    expect(formatFeedDateRange(acrossYears, locale)).toMatch(/2099.*2100/);
  }
});

for (const [locale, date, spots, menu, action, schedule, details, close] of [
  [
    "en",
    "Mar 7",
    "1 spot left",
    "Open menu",
    "View",
    "1:00 PM - 3:30 PM",
    "View Details",
    "Close info window",
  ],
  [
    "es",
    "7 mar",
    "Queda 1 plaza",
    "Abrir menú",
    "Ver",
    "13:00 - 15:30",
    "Ver detalles",
    "Cerrar información",
  ],
  [
    "zh",
    "3月7日",
    "剩余 1 个名额",
    "打开菜单",
    "查看",
    "13:00 - 15:30",
    "查看详情",
    "关闭信息窗口",
  ],
] as const) {
  test(`${locale} cards, lists, tables and map popups preserve authored data and the project URL`, () => {
    for (const view of ["card", "list", "table", "popup"] as const) {
      const html = renderToStaticMarkup(
        view === "popup" ? (
          <ProjectMapInfoWindow
            project={project}
            locale={locale}
            onClose={noop}
          />
        ) : (
          <ProjectViewToggle
            locale={locale}
            projects={[project]}
            view={view}
            onViewChangeAction={noop}
          />
        ),
      );
      expect(html).toContain("River Garden");
      expect(html).toContain("North Gate");
      expect(html).toContain('href="/projects/garden"');
      expect(html).toContain(date);
      if (view === "table") {
        expect(html).toContain(schedule);
        expect(html).toContain(action);
      } else {
        expect(html).toContain(spots);
        if (view === "popup") {
          expect(html).toContain(details);
          expect(html).toContain(`aria-label="${close}"`);
        } else {
          expect(html).toContain(menu);
        }
      }
    }
  });
}

test("day and role counts, missing times and capacity use local grammar", () => {
  const multiDay: ProjectWithSignups = {
    ...project,
    event_type: "multiDay",
    schedule: {
      multiDay: [
        { date: "2099-03-09", slots: [] },
        { date: "2099-03-07", slots: [] },
      ],
    },
  };
  expect(formatDateDisplay(multiDay)).toBe("Mar 7, 9");
  expect(formatDateDisplay(multiDay, "zh")).toBe("3月7日、3月9日");
  expect(getEventScheduleSummary(multiDay, "es")).toBe(
    "2 días (7 mar al 9 mar)",
  );
  const roles: ProjectWithSignups = {
    ...project,
    event_type: "sameDayMultiArea",
    schedule: {
      sameDayMultiArea: {
        date: "2099-03-07",
        overallStart: "09:00",
        overallEnd: "12:00",
        roles: [
          {
            name: "Guide",
            volunteers: 1,
            startTime: "09:00",
            endTime: "12:00",
          },
        ],
      },
    },
  };
  expect(getEventScheduleSummary(roles, "zh")).toBe("2099年3月7日，1 个岗位");
  expect(getEventScheduleSummary(roles, "es")).toContain("1 función");
  expect(getEventScheduleSummary({ ...project, schedule: {} }, "es")).toBe(
    "Sin especificar",
  );
  expect(formatSpots(0, "zh")).toBe("名额已满");
  expect(formatSpots(2, "es")).toBe("Quedan 2 plazas");
});

test("a failed feed offers retry, a filtered feed offers reset, and an empty list links to signup", () => {
  const failed = renderToStaticMarkup(
    <ProjectFeedMessage state="error" locale="zh" onRetry={noop} />,
  );
  expect(failed).toContain('role="alert"');
  expect(failed).toContain("无法加载项目");
  expect(failed).toContain("重试");
  expect(failed).not.toContain("未找到项目");
  const filtered = renderToStaticMarkup(
    <ProjectFeedMessage state="filtered" locale="es" onClear={noop} />,
  );
  expect(filtered).toContain("Borrar todos los filtros");
  expect(filtered).not.toContain("/signup");
  const empty = renderToStaticMarkup(
    <ProjectFeedMessage state="empty" locale="es" onClear={noop} />,
  );
  expect(empty).toContain("Explorar organizaciones");
  expect(empty).toContain(
    'href="/signup?redirect=%2Fprojects%2Fcreate&amp;lang=es"',
  );
});

test("the actual calendar labels month navigation in Spanish and Simplified Chinese", () => {
  const value = { from: new Date(2099, 2, 7) };
  for (const [locale, next, previous] of [
    ["es", "Ir al mes siguiente", "Ir al mes anterior"],
    ["zh", "前往下个月", "前往上个月"],
  ] as const) {
    const picker = ProjectFeedDatePicker({ locale, value, onChange: noop });
    const calendar = elements(picker).find(
      (node) => node.props.mode === "range",
    );
    expect(calendar).toBeDefined();
    const html = renderToStaticMarkup(calendar!);
    expect(html).toContain(`aria-label="${next}"`);
    expect(html).toContain(`aria-label="${previous}"`);
    expect(html).not.toContain("Go to the Next Month");
    expect(calendar?.props.selected).toBe(value);
  }
});
