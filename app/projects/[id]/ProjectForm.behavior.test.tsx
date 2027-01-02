import { expect, mock, test } from "bun:test";
import {
  fireEvent,
  installMinimalDom,
  type MinimalFormElement,
} from "@/tests/support/minimal-dom";
import type { AnonymousSignupData } from "@/types";
import {
  loadSavedAnonymousProfile,
  ANON_PROFILE_STORAGE_KEY,
  ANON_PROFILE_AUTO_APPLY_KEY,
  clearSavedAnonymousProfile,
  saveAnonymousProfile,
  clearLegacySignupData,
} from "./signup-form-profile";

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
mock.module("@/components/ui/checkbox", () => ({
  Checkbox: ({
    id,
    checked,
    onCheckedChange,
  }: {
    id: string;
    checked: boolean;
    onCheckedChange: (value: boolean) => void;
  }) => (
    <button
      type="button"
      id={id}
      aria-pressed={checked}
      onClick={() => onCheckedChange(!checked)}
    >
      Remember
    </button>
  ),
}));

const waiverKey = "letsassist.anonymous-signup-waiver-cache.v1";
const store = new Map<string, string>();
const storage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, value);
  },
  removeItem: (key: string) => {
    store.delete(key);
  },
};
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: storage,
});
const { ProjectSignupForm } = await import("./ProjectForm");

for (const custom of [true, false]) {
  test(`a failed ${custom ? "custom" : "quick"} signup keeps answers and requires fresh verification`, async () => {
    retry.mockClear();
    store.clear();
    store.set(waiverKey, "stale");
    let failed = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    const onSubmit = mock(
      async (
        _guest: AnonymousSignupData,
        _waiver: unknown,
        _answers?: Record<string, unknown>,
      ) => (failed ? "Slot is full." : undefined),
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
            enableSavedInfoReuse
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
      expect(store.has(waiverKey)).toBe(false);
      type("name", "Guest volunteer");
      expect(input("remember-guest").getAttribute("aria-pressed")).toBe(
        "false",
      );
      if (custom)
        act(() => {
          fireEvent(input("remember-guest"), "click");
        });
      type("email", "guest@example.test");
      if (custom) {
        expect(container.textContent).not.toContain("Verification widget");
        await submit();
        type("question-task", "Setup");
      }
      expect(container.textContent).toContain("Verification widget");
      expect(store.size).toBe(0);
      act(() => verify("first"));
      await submit();
      expect(container.textContent).toContain("Slot is full.");
      expect(input(custom ? "question-task" : "email").value).toBe(
        custom ? "Setup" : "guest@example.test",
      );
      expect(retry).toHaveBeenCalled();
      await submit();
      expect(onSubmit).toHaveBeenCalledTimes(1);
      expect(store.size).toBe(0);
      failed = false;
      act(() => verify("second"));
      await submit();
      expect(onSubmit.mock.calls.map(([data]) => data.captchaToken)).toEqual([
        "first",
        "second",
      ]);
      if (custom) {
        expect(onSubmit.mock.calls[1][2]).toEqual({ task: "Setup" });
        const saved = JSON.parse(store.get(ANON_PROFILE_STORAGE_KEY)!);
        expect(saved).toEqual({
          name: "Guest volunteer",
          email: "guest@example.test",
          updatedAt: expect.any(String),
        });
      } else {
        expect(store.size).toBe(0);
      }
    } finally {
      act(() => root.unmount());
      document.body.removeChild(container);
    }
  });
}

test("forget removes old details, waiver hints and auto-apply without transferring preferences to a new guest", () => {
  store.clear();
  saveAnonymousProfile({ name: "First Guest", email: "guest1@example.test" });
  store.set(ANON_PROFILE_AUTO_APPLY_KEY, "true");
  saveAnonymousProfile({ name: "Another Guest", email: "guest2@example.test" });
  expect(store.has(ANON_PROFILE_AUTO_APPLY_KEY)).toBe(false);
  store.set(ANON_PROFILE_AUTO_APPLY_KEY, "true");
  store.set(waiverKey, "stale");
  store.set("letsassist.anonymous-signup-profile.v1", "legacy");
  expect(clearSavedAnonymousProfile()).toBe(true);
  expect(store.size).toBe(0);
});

test("blocked storage never invalidates a signup or claims to have cleared saved info", () => {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get() {
      throw new Error("Storage unavailable");
    },
  });
  try {
    expect(() =>
      saveAnonymousProfile({
        name: "Guest volunteer",
        email: "guest@example.test",
      }),
    ).not.toThrow();
    expect(clearLegacySignupData).not.toThrow();
    expect(clearSavedAnonymousProfile()).toBe(false);
  } finally {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: storage,
    });
  }
});

test("previously collected guest details never appear or auto-fill without consent", () => {
  store.clear();
  store.set(
    "letsassist.anonymous-signup-profile.v2",
    JSON.stringify({ name: "Old Guest", email: "old@example.test" }),
  );
  store.set("letsassist.anonymous-signup-auto-apply.v1", "true");
  expect(loadSavedAnonymousProfile()).toBeNull();
  expect(clearLegacySignupData()).toBe(true);
  expect(store.size).toBe(0);
});

test("saved details cannot be applied or forgotten in the middle of a submission", async () => {
  store.clear();
  saveAnonymousProfile({
    name: "Guest volunteer",
    email: "guest@example.test",
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  try {
    await act(async () => {
      root.render(
        <ProjectSignupForm
          enableSavedInfoReuse
          isSubmitting
          onSubmit={async () => undefined}
          onCancel={() => {}}
        />,
      );
    });
    for (const label of ["Forget", "Use saved info"]) {
      const button = container.find(
        (node) => node.tagName === "BUTTON" && node.textContent === label,
      );
      expect(button).toBeTruthy();
      expect(button?.hasAttribute("disabled")).toBe(true);
    }
  } finally {
    act(() => root.unmount());
    document.body.removeChild(container);
    store.clear();
  }
});
