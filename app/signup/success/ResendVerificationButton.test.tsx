import { expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { fireEvent, installMinimalDom } from "@/tests/support/minimal-dom";
import { verificationCopy } from "@/lib/i18n/auth-verification";
import { authCopy } from "@/lib/i18n/auth";
import { SECURE_CHECK_TIMEOUT_MS } from "@/lib/auth/secure-check";

const { document } = installMinimalDom();
const success = mock((_message: string) => {});
const error = mock((_message: string) => {});
const resend = mock(async (_email: string, _token: string, _path: string) => ({
  success: true,
  message: "Untranslated server response",
}));
mock.module("../actions", () => ({ resendVerificationEmail: resend }));
mock.module("sonner", () => ({ toast: { success, error } }));

// Render the real dialog content and labels inline without a browser portal.
const inline = ({ children }: { children?: ReactNode }) => (
  <div>{children}</div>
);
mock.module("@base-ui/react/dialog", () => ({
  Dialog: {
    Root: inline,
    Portal: inline,
    Popup: inline,
    Backdrop: inline,
    Title: inline,
    Description: inline,
    Close: inline,
  },
}));
type Widget = {
  locale?: string;
  onLoad: () => void;
  onError: (code: string) => void;
  onVerify: (value: string) => void;
};
let widget: Widget;
mock.module("@/components/ui/turnstile", () => ({
  clearStaleTurnstileScript: mock(),
  TurnstileComponent: (props: Widget) => {
    widget = props;
    return null;
  },
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { renderToStaticMarkup } = await import("react-dom/server");
const { DialogContent } = await import("@/components/ui/dialog");
const { BotVerificationDialog } =
  await import("@/components/shared/BotVerificationDialog");
const { ResendVerificationButton } = await import("./ResendVerificationButton");

test("the shared close control and verification dialog keep their English defaults", () => {
  expect(renderToStaticMarkup(<DialogContent />)).toContain(
    'class="sr-only">Close</span>',
  );
  const html = renderToStaticMarkup(
    <BotVerificationDialog isOpen onClose={mock()} onVerified={mock()} />,
  );
  expect(html).toContain("Verify You&#x27;re Human");
  expect(html).toContain("Complete the security challenge to continue.");
  expect(html).toContain("Cancel");
  expect(html).toContain(">Verify</button>");
  expect(html).toContain("Preparing secure check");
});

test.each([
  [
    "es",
    "Cancelar",
    "Cerrar",
    "Preparando la verificación",
    "Falló la verificación.",
  ],
  ["zh", "取消", "关闭", "正在准备安全验证", "验证失败，请重试。"],
] as const)(
  "the %s resend verifies once per request and only shows localized feedback",
  async (locale, cancel, close, preparing, failure) => {
    resend.mockClear();
    success.mockClear();
    error.mockClear();
    const copy = verificationCopy[locale];
    const email = "example@local.test";
    const redirectPath = "/projects/create?from=sample&step=1#details";
    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    const originalTimeout = globalThis.setTimeout;
    let tick: (() => void) | undefined;
    let checksStarted = 0;
    globalThis.setTimeout = ((callback: () => void, ms: number) => {
      if (ms === 1000) {
        tick = callback;
        return 0;
      }
      if (ms === SECURE_CHECK_TIMEOUT_MS) checksStarted++;
      return originalTimeout(callback, ms);
    }) as unknown as typeof setTimeout;

    try {
      await act(() =>
        root.render(
          <ResendVerificationButton
            locale={locale}
            email={email}
            redirectPath={redirectPath}
          />,
        ),
      );
      const button = container.find((node) => node.tagName === "BUTTON");
      if (!button) throw new Error("Expected resend button");
      expect(button.hasAttribute("disabled")).toBe(true);
      expect(button.textContent).toBe(copy.countdown(60));
      for (let second = 0; second < 60; second++) {
        const next = tick;
        if (!next) throw new Error("Missing countdown timer");
        tick = undefined;
        await act(() => next());
      }
      expect(checksStarted).toBe(0);
      expect(button.textContent).toBe(copy.resend);
      expect(button.hasAttribute("disabled")).toBe(false);
      await act(() => void fireEvent(button, "click"));
      expect(checksStarted).toBe(1);
      expect(widget.locale).toBe(locale);
      for (const text of [
        cancel,
        close,
        preparing,
        copy.verifyTitle,
        copy.verifyDescription,
        copy.submit,
      ]) {
        expect(container.textContent).toContain(text);
      }
      await act(() => widget.onLoad());
      await act(() => widget.onError("provider detail"));
      expect(container.textContent).toContain(failure);
      expect(container.textContent).not.toContain("provider detail");

      const cancelButton = container.find(
        (node) => node.tagName === "BUTTON" && node.textContent === cancel,
      );
      if (!cancelButton) throw new Error("Expected cancel button");
      const canceled = widget;
      await act(() => void fireEvent(cancelButton, "click"));
      await act(() => canceled.onVerify("late"));
      expect(resend).not.toHaveBeenCalled();

      await act(() => void fireEvent(button, "click"));
      await act(() => canceled.onVerify("later"));
      expect(resend).not.toHaveBeenCalled();
      expect(container.textContent).toContain(copy.verifyTitle);
      resend.mockRejectedValueOnce(new Error("provider detail"));
      await act(async () => widget.onVerify("failed"));
      expect(error).toHaveBeenCalledWith(authCopy[locale].retry);
      expect(success).not.toHaveBeenCalled();
      expect(button.hasAttribute("disabled")).toBe(false);
      resend.mockClear();
      error.mockClear();

      await act(() => void fireEvent(button, "click"));
      await act(async () => {
        widget.onVerify("fixture");
        widget.onVerify("duplicate");
      });
      expect(resend).toHaveBeenCalledTimes(1);
      expect(resend).toHaveBeenCalledWith(email, "fixture", redirectPath);
      expect(success).toHaveBeenCalledWith(copy.requested);
      expect(error).not.toHaveBeenCalled();
      expect(button.textContent).toBe(copy.countdown(60));
      expect(button.hasAttribute("disabled")).toBe(true);
    } finally {
      globalThis.setTimeout = originalTimeout;
      await act(() => root.unmount());
    }
  },
);
