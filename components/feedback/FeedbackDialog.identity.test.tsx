import { expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import {
  fireEvent,
  installMinimalDom,
  type MinimalFormElement,
} from "@/tests/support/minimal-dom";

const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
let user = { id: "first", email: "first@example.test" };
mock.module("@/hooks/useAuth", () => ({
  useAuth: () => ({ user, loading: false }),
}));
mock.module("./general-feedback", () => ({
  createFeedbackWriter: () => async () => {},
}));
const wrapper = ({ children }: { children?: ReactNode }) => (
  <div>{children}</div>
);
mock.module("@/components/ui/dialog", () => ({
  Dialog: wrapper,
  DialogContent: wrapper,
  DialogDescription: wrapper,
  DialogTitle: wrapper,
  DialogFooter: wrapper,
  DialogHeader: wrapper,
}));
mock.module("@/components/ui/toggle-group", () => ({
  ToggleGroup: wrapper,
  ToggleGroupItem: wrapper,
}));
const { FeedbackDialog } = await import("./FeedbackDialog");

test("a draft belongs to its author and clears when the signed-in account changes", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  const show = () =>
    act(async () => {
      root.render(<FeedbackDialog onOpenChangeAction={() => {}} />);
    });
  const field = (id: string) =>
    container.find(
      (element) => element.getAttribute("id") === id,
    ) as MinimalFormElement;
  const fill = (id: string, value: string) =>
    act(() => {
      const node = field(id);
      Object.assign(node, { type: "text" });
      Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(node),
        "value",
      )?.set?.call(node, value);
      fireEvent(node, "input");
    });
  try {
    await show();
    fill("title", "First user's draft");
    fill("feedback", "Private feedback");
    await show();
    expect(field("title").value).toBe("First user's draft");
    expect(field("feedback").value).toBe("Private feedback");
    user = { id: "second", email: "second@example.test" };
    await show();
    expect(field("title").value).toBe("");
    expect(field("feedback").value).toBe("");
    expect(container.textContent).toContain("second@example.test");
  } finally {
    act(() => root.unmount());
    document.body.removeChild(container);
  }
});
