import { expect, mock, test } from "bun:test";
import { installMinimalDom } from "@/tests/support/minimal-dom";
import type { MemberHoursMap, MemberHoursPeriod } from "./members-shared";

type Response = { memberHours: MemberHoursMap; error?: string };
const requests: Array<{
  group: string;
  period: MemberHoursPeriod;
  resolve: (result: Response) => void;
  reject: (error: Error) => void;
}> = [];
mock.module("./member-hours-actions", () => ({
  getMemberVolunteerHours: (group: string, period: MemberHoursPeriod) =>
    new Promise<Response>((resolve, reject) =>
      requests.push({ group, period, resolve, reject }),
    ),
}));
mock.module("./admin/actions", () => ({
  getOrganizationMembers: async () => [],
}));

const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useMemberHours } = await import("./use-member-hours");

test("failed, replaced, and unauthorized reads never provide stale hours", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  let current!: ReturnType<typeof useMemberHours>;
  function Harness(props: Parameters<typeof useMemberHours>[0]) {
    current = useMemberHours(props);
    return null;
  }
  const render = (
    organizationId: string,
    dateRange?: MemberHoursPeriod,
    enabled = true,
  ) =>
    act(() =>
      root.render(<Harness {...{ organizationId, dateRange, enabled }} />),
    );
  const hours = { memberHours: { seat: { totalHours: 1, eventCount: 2 } } };
  try {
    await render("first");
    expect(current.loadingHours).toBe(true);
    await act(() => requests[0].resolve(hours));
    expect(current.memberHours.seat.totalHours).toBe(1);

    const range = { from: new Date(2026, 2, 8) };
    await render("first", range);
    expect(current.memberHours).toEqual({});
    expect(requests[1].period?.to).toEqual(new Date(2026, 2, 9));
    await render("second", range);
    expect(requests[2].group).toBe("second");
    await act(() =>
      requests[2].resolve({ memberHours: {}, error: "unavailable" }),
    );
    await act(() => requests[1].resolve(hours));
    expect(current.hoursFailed).toBe(true);
    expect(current.memberHours).toEqual({});
    await act(() => current.retryHours());
    expect(current.loadingHours).toBe(true);
    await act(() => requests[3].reject(new Error("offline")));
    expect(current.hoursFailed).toBe(true);
    await act(() => current.retryHours());
    await act(() => requests[4].resolve(hours));
    expect(current.memberHours.seat.totalHours).toBe(1);
    await render("second", range, false);
    expect(current.memberHours).toEqual({});
    expect(requests).toHaveLength(5);
  } finally {
    await act(() => root.unmount());
  }
});
