import { expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import {
  fireEvent,
  installMinimalDom,
  type MinimalFormElement,
} from "@/tests/support/minimal-dom";

const { document } = installMinimalDom();
const origin = "https://example.test";
const push = mock((_href: string) => {});
const email = "test+signup@example.test";
const signup = mock(async () => ({
  success: true,
  email,
  message: "Generic response",
}));
mock.module("next/navigation", () => ({ useRouter: () => ({ push }) }));
mock.module("next/link", () => ({
  default: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
mock.module("next/image", () => ({ default: () => null }));
mock.module("./actions", () => ({ signup, signInWithGoogle: mock() }));
mock.module("@/components/ui/turnstile", () => ({
  clearStaleTurnstileScript: mock(),
  TurnstileComponent: ({
    onLoad,
    onVerify,
  }: {
    onLoad: () => void;
    onVerify: (value: string) => void;
  }) => (
    <button
      type="button"
      id="verify"
      onClick={() => {
        onLoad();
        onVerify("test-widget");
      }}
    >
      Verify
    </button>
  ),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: SignupClient } = await import("./SignupClient");

test.each(["en", "es", "zh"] as const)(
  "a successful %s signup carries only the language, email and original destination",
  async (locale) => {
    push.mockClear();
    signup.mockClear();
    const redirect = "/projects/create?source=demo&step=1#details";
    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    try {
      await act(() =>
        root.render(
          <SignupClient
            locale={locale}
            redirectPath={redirect}
            prefilledEmail={email}
            staffToken="fictional"
            orgUsername="demo"
          />,
        ),
      );
      const form = container.find((node) => node.tagName === "FORM");
      const verify = container.find(
        (node) => node.getAttribute("id") === "verify",
      );
      if (!form || !verify)
        throw new Error("Missing signup form or security check");
      await act(() => {
        for (const [id, value] of [
          ["fullName", "Demo Person"],
          ["password", "fictional-pass-123"],
        ]) {
          const input = form.find(
            (node) => node.getAttribute("id") === id,
          ) as MinimalFormElement;
          input.type ||= "text";
          Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(input),
            "value",
          )?.set?.call(input, value);
          fireEvent(input, "input");
        }
        fireEvent(verify, "click");
      });
      await act(async () => {
        fireEvent(form, "submit");
      });
      expect(signup).toHaveBeenCalledTimes(1);
      expect(push).toHaveBeenCalledTimes(1);
      const url = new URL(push.mock.calls[0][0], origin);
      expect(url.pathname).toBe("/signup/success");
      const expected = new URLSearchParams({ email, redirect });
      if (locale !== "en") expected.set("lang", locale);
      expect([...url.searchParams].sort()).toEqual([...expected].sort());
    } finally {
      await act(() => root.unmount());
    }
  },
);
