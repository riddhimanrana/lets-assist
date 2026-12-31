import { expect, mock, test } from "bun:test";
import { installMinimalDom } from "@/tests/support/minimal-dom";
const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ProjectViewToggle } = await import("../ProjectViewToggle");

test("project results still render when browser storage refuses reads and writes", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const blocked = mock(() => {
    throw new Error("Storage unavailable");
  });
  const root = createRoot(document.createElement("div") as unknown as Element);
  const change = mock(() => {});
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: blocked, setItem: blocked },
    });
    await act(async () =>
      root.render(
        <ProjectViewToggle
          view="card"
          projects={[]}
          onViewChangeAction={change}
        />,
      ),
    );
    await act(async () =>
      root.render(
        <ProjectViewToggle
          view="table"
          projects={[]}
          onViewChangeAction={change}
        />,
      ),
    );
    expect(blocked.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(change).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
    await act(async () => root.unmount());
  }
});
