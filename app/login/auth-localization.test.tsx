import { expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { authErrorMessage } from "@/lib/i18n/auth-errors";
import { fireEvent, installMinimalDom } from "@/tests/support/minimal-dom";

const { document } = installMinimalDom();
const unexpectedAuth = mock(() => {
  throw new Error("Invalid forms must never send authentication requests.");
});
mock.module("next/navigation", () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));
mock.module("next/link", () => ({
  default: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
mock.module("next/image", () => ({ default: () => null }));
mock.module("@/lib/supabase/client", () => ({ createClient: unexpectedAuth }));
mock.module("@/app/login/actions", () => ({
  applyPostLoginAffiliations: unexpectedAuth,
  signInWithGoogle: unexpectedAuth,
}));
mock.module("@/app/signup/actions", () => ({
  signup: unexpectedAuth,
  signInWithGoogle: unexpectedAuth,
}));
mock.module("@/components/ui/turnstile", () => ({
  clearStaleTurnstileScript: mock(),
  TurnstileComponent: ({
    locale,
    onError,
  }: {
    locale: string;
    onError: () => void;
  }) => (
    <button type="button" data-widget-locale={locale} onClick={() => onError()}>
      Fail test widget
    </button>
  ),
}));

const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: LoginClient } = await import("./LoginClient");
const { default: SignupClient } = await import("../signup/SignupClient");

for (const [name, Form] of [
  ["login", LoginClient],
  ["signup", SignupClient],
] as const) {
  test(`${name} reports validation problems in the current language`, async () => {
    const container = document.createElement("div");
    const root = createRoot(container as unknown as Element);
    try {
      await act(() => root.render(<Form locale="es" />));
      const form = container.find((element) => element.tagName === "FORM");
      if (!form) throw new Error("Expected an authentication form");
      await act(async () => {
        fireEvent(form, "submit");
      });
      expect(container.textContent).toContain(
        "Ingresa una dirección de correo electrónico válida.",
      );
      expect(container.textContent).toContain(
        name === "login"
          ? "Ingresa tu contraseña."
          : "La contraseña debe tener al menos 8 caracteres.",
      );
      const password = container.find(
        (element) => element.getAttribute("id") === "password",
      );
      expect(password?.getAttribute("aria-describedby")).toContain(
        "password-error",
      );
      if (name === "signup") {
        expect(password?.getAttribute("aria-describedby")).toContain(
          "signup-password-rules",
        );
        expect(container.textContent).toContain(
          "El nombre completo debe tener al menos 3 caracteres.",
        );
      }
      await act(() => root.render(<Form locale="zh" />));
      expect(container.textContent).toContain("请输入有效的邮箱地址。");
      expect(container.textContent).toContain(
        name === "login" ? "请输入密码。" : "密码至少需要 8 个字符。",
      );
      expect(container.textContent).not.toContain("Ingresa una dirección");
      expect(unexpectedAuth).not.toHaveBeenCalled();
    } finally {
      await act(() => root.unmount());
    }
  });
}

test("a failed security check offers a translated retry without submitting", async () => {
  const container = document.createElement("div");
  const root = createRoot(container as unknown as Element);
  try {
    await act(() => root.render(<SignupClient locale="es" />));
    const widget = container.find(
      (element) => element.getAttribute("data-widget-locale") === "es",
    );
    if (!widget) throw new Error("Expected a Spanish widget");
    await act(() => {
      fireEvent(widget, "click");
    });
    expect(container.textContent).toContain(
      "No se cargó la verificación de seguridad",
    );
    expect(container.textContent).toContain("Reintentar");
    await act(() => root.render(<SignupClient locale="zh" />));
    const retry = container.find(
      (element) =>
        element.tagName === "BUTTON" && element.textContent === "重试",
    );
    if (!retry) throw new Error("Expected the retry button");
    expect(retry.getAttribute("type")).toBe("button");
    await act(() => {
      fireEvent(retry, "click");
    });
    expect(container.textContent).toContain("正在准备安全验证");
    expect(
      container.find(
        (element) => element.getAttribute("data-widget-locale") === "zh",
      ),
    ).toBeTruthy();
    expect(unexpectedAuth).not.toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
  }
});

test("combined password feedback retains every reason and leaves unknown messages intact", () => {
  const message =
    "Use a longer password. This password is commonly used or compromised. Choose a different one.";
  expect(authErrorMessage("en", message)).toBe(message);
  expect(authErrorMessage("es", message)).toBe(
    "Usa una contraseña más larga. Esta contraseña es muy común o se ha filtrado. Elige otra.",
  );
  expect(authErrorMessage("zh", message)).toBe(
    "请使用更长的密码。这个密码过于常见或已泄露，请换一个密码。",
  );
  const unknown = "Use a longer password. Unrecognized message.";
  expect(authErrorMessage("es", unknown)).toBe(unknown);
});
