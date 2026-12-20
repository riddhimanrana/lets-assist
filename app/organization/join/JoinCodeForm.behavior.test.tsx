import { expect, mock, test } from "bun:test";
import * as React from "react";

// A query-only navigation keeps this client component mounted. Preserve
// its local state while the server supplies a new lookup result.
const slots: unknown[] = [];
let cursor = 0;
const input = { value: "", focus() {} };
const destinations: string[] = [];
let pending = false;
mock.module("react", () => ({
  ...React,
  useId: () => "fixture-code",
  useRef: () => ({ current: input }),
  useState(initial: unknown) {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [
      slots[index],
      (value: unknown) => {
        slots[index] = value;
      },
    ];
  },
  useTransition: () => [pending, (change: () => void) => change()],
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ push: (path: string) => destinations.push(path) }),
}));

const { JoinCodeForm } = await import("./JoinCodeForm");

type Element = React.ReactElement<Record<string, unknown>>;
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!React.isValidElement<Record<string, unknown>>(value)) return [];
  return [value, ...elements(value.props.children)];
}

function render(initialError?: string) {
  cursor = 0;
  const tree = elements(JoinCodeForm({ initialError }));
  const field = tree.find((element) => element.props.id === "fixture-code")!;
  const message = tree.find((element) => element.props.role === "alert");
  return {
    message: message?.props.children,
    describedBy: field.props["aria-describedby"],
    change: field.props.onChange as () => void,
    submit: () =>
      (tree[0].props.onSubmit as (event: object) => void)({
        preventDefault() {},
      }),
  };
}

test("a standalone code entry shows each new lookup result, including repeated stale codes", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    value: { location: { origin: "https://example.test" } },
    configurable: true,
  });
  try {
    let message: string | undefined;
    for (const code of ["001234", "006789", "006789"]) {
      input.value = code;
      render(message).change();
      expect(render(message).message).toBeUndefined();
      render(message).submit();
      expect(destinations.at(-1)).toBe("/organization/join?code=" + code);
      pending = true;
      expect(render(message).message).toBeUndefined();
      pending = false;
      message = "Ask your organizer for the latest code.";
      expect(render(message).message).toBe(message);
      expect(render(message).describedBy).toBe("fixture-code-error");
    }
    input.value = "123";
    render(message).change();
    render(message).submit();
    expect(render(message).message).toContain("six digits");
    expect(destinations).toHaveLength(3);
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
