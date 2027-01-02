import { expect, mock, test } from "bun:test";
import {
  fireEvent,
  installMinimalDom,
  type MinimalFormElement,
} from "@/tests/support/minimal-dom";
import type { AnonymousSignupData } from "@/types";

const { document } = installMinimalDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");

let verify!: (token: string) => void;
const retry = mock(() => {});
mock.module("@/components/ui/turnstile", () => ({
  clearStaleTurnstileScript: retry,
  TurnstileComponent: ({ onVerify }: { onVerify: typeof verify }) => {
    verify = onVerify;
    return <div>Verification widget</div>;
  },
}));
mock.module("@/components/waiver/WaiverSigningDialog", () => ({
  WaiverSigningDialog: () => null,
}));
mock.module("@/lib/anonymous-signup-security", () => ({
  shouldRenderTurnstileWidget: () => true,
}));
const { ProjectSignupForm } = await import("./ProjectForm");

for (const custom of [true, false]) {
  test(`a failed ${custom ? "custom" : "quick"} signup keeps answers and requires fresh verification`, async () => {
    retry.mockClear();
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    const onSubmit = mock(
      async (
        _guest: AnonymousSignupData,
        _waiver: unknown,
        _answers?: Record<string, unknown>,
      ) => "Slot is full.",
    );
    const input = (id: string) =>
      container.find(
        (node) => node.getAttribute("id") === id,
      ) as MinimalFormElement;
    const type = (id: string, value: string) =>
      act(() => {
        const node = input(id);
        // The test DOM doesn't reflect name and type attributes as properties.
        Object.assign(node, { name: id, type: "text" });
        Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(node),
          "value",
        )?.set?.call(node, value);
        fireEvent(node, "input");
      });
    const submit = () =>
      act(async () => {
        fireEvent(
          container.find((node) => node.tagName === "FORM")!,
          "submit",
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    try {
      await act(async () => {
        root.render(
          <ProjectSignupForm
            onSubmit={onSubmit}
            onCancel={() => {}}
            signupFormSchema={
              custom
                ? {
                    version: 1,
                    sections: [
                      {
                        fields: [
                          {
                            key: "task",
                            type: "text",
                            label: "Task",
                            required: true,
                          },
                        ],
                      },
                    ],
                  }
                : null
            }
          />,
        );
      });
      type("name", "Guest volunteer");
      type("email", "guest@example.test");
      if (custom) {
        expect(container.textContent).not.toContain("Verification widget");
        await submit();
        type("question-task", "Setup");
      }
      expect(container.textContent).toContain("Verification widget");
      act(() => verify("first"));
      await submit();
      expect(container.textContent).toContain("Slot is full.");
      expect(input(custom ? "question-task" : "email").value).toBe(
        custom ? "Setup" : "guest@example.test",
      );
      expect(retry).toHaveBeenCalled();
      await submit();
      expect(onSubmit).toHaveBeenCalledTimes(1);
      act(() => verify("second"));
      await submit();
      expect(onSubmit.mock.calls.map(([data]) => data.captchaToken)).toEqual([
        "first",
        "second",
      ]);
      if (custom) expect(onSubmit.mock.calls[1][2]).toEqual({ task: "Setup" });
    } finally {
      act(() => root.unmount());
      document.body.removeChild(container);
    }
  });
}
