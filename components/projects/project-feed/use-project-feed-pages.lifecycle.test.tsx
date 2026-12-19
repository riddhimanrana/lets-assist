import { expect, mock, test } from "bun:test";
import { installMinimalDom } from "@/tests/support/minimal-dom";

mock.module("@/lib/safe-console", () => ({ safeConsole: { error: () => {} } }));
const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { useProjectFeedPages, PROJECT_FEED_PAGE_SIZE } =
  await import("./use-project-feed-pages");

test("search replacement, append retries, and teardown preserve the active page", async () => {
  const original = {
    fetch: globalThis.fetch,
    addEventListener: window.addEventListener,
    removeEventListener: window.removeEventListener,
  };
  const pending: {
    query: URLSearchParams;
    signal: AbortSignal;
    resolve: (response: Response) => void;
  }[] = [];
  const listeners = new Map<string, () => void>();
  Object.assign(globalThis, {
    fetch: (path: string, options: { signal: AbortSignal }) =>
      new Promise<Response>((resolve) => {
        pending.push({
          query: new URL(path, "https://test.invalid").searchParams,
          signal: options.signal,
          resolve,
        });
      }),
    addEventListener: (event: string, listener: () => void) =>
      listeners.set(event, listener),
    removeEventListener: (event: string) => listeners.delete(event),
  });
  const answer = (index: number, data: unknown, status = 200) =>
    act(async () => {
      pending[index].resolve(Response.json(data, { status }));
    });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  let page!: ReturnType<typeof useProjectFeedPages>;
  function Harness({ term }: { term: string }) {
    page = useProjectFeedPages(term);
    return null;
  }
  const render = (term: string) =>
    act(() => root.render(<Harness term={term} />));
  try {
    await render("");
    await render("Pantry & park");
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending[1].query.get("search")).toBe("Pantry & park");
    const rows = Array.from({ length: PROJECT_FEED_PAGE_SIZE }, (_, index) => ({
      id: String(index),
    }));
    await answer(1, rows);
    await answer(0, [{ id: "old" }]);
    expect(page.projects.map(({ id }) => ({ id }))).toEqual(rows);
    await act(() => {
      page.loadMore();
      page.loadMore();
    });
    expect(pending).toHaveLength(3);
    expect(pending[2].query.get("offset")).toBe("20");
    await answer(2, null, 503);
    expect(page.error).toBe("error");
    expect(page.projects.map(({ id }) => ({ id }))).toEqual(rows);
    await act(() => page.retry());
    expect(pending[3].query.get("offset")).toBe("20");
    await answer(3, [{ id: "19", title: "Updated" }, ...rows.slice(0, -1)]);
    expect(page.projects).toHaveLength(20);
    expect(page.projects[19].title).toBe("Updated");
    expect(page.error).toBeNull();
    await act(() => page.loadMore());
    expect(pending[4].query.get("offset")).toBe("40");
    await answer(4, [{ id: "new" }]);
    expect(page.projects).toHaveLength(21);
    expect(page.more).toBe(false);

    await render("elsewhere");
    expect(page.projects).toEqual([]);
    await answer(5, [{}]);
    expect(page.error).toBe("error");
    await act(() => page.retry());
    await answer(6, null, 403);
    expect(page.error).toBe("restricted");
    await act(() => page.retry());
    await act(() => listeners.get("pagehide")?.());
    expect(pending[7].signal.aborted).toBe(true);
    await answer(7, [{ id: "hidden" }]);
    expect(page.projects).toEqual([]);
    await act(() =>
      (
        listeners.get("pageshow") as unknown as (event: {
          persisted: boolean;
        }) => void
      )({ persisted: true }),
    );
    expect(pending[8].query.get("search")).toBe("elsewhere");
  } finally {
    await act(() => root.unmount());
    Object.assign(globalThis, original);
  }
  expect(pending.at(-1)?.signal.aborted).toBe(true);
  expect(listeners.has("pagehide")).toBe(false);
});
