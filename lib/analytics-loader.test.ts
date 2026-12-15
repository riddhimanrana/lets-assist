import { expect, mock, test } from "bun:test";
import type { PostHogConfig } from "posthog-js";

// Execute the actual production entry point with only the network SDK replaced.
// The browser privacy suite exercises the complementary real SDK transport.
test("private first visits defer the SDK until one eligible transition with DNT off", async () => {
  const values = {
    NODE_ENV: "production",
    NEXT_PUBLIC_VERCEL_ENV: "production",
    NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_synthetic",
    NEXT_PUBLIC_POSTHOG_HOST: "https://analytics.invalid",
  };
  const previous = Object.keys(values).map(
    (key) => [key, process.env[key]] as const,
  );
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const location = new URL("https://lets-assist.com/dashboard");
  const navigator = { doNotTrack: "0" };
  const init = mock(
    (_token: string, _configuration: Partial<PostHogConfig>) => {},
  );
  mock.module("posthog-js", () => ({ default: { init } }));
  try {
    Object.assign(process.env, values);
    Object.defineProperty(globalThis, "window", {
      value: { location, navigator },
      configurable: true,
    });
    const { onRouterTransitionStart } =
      await import("../instrumentation-client");
    onRouterTransitionStart("/dashboard");
    onRouterTransitionStart("https://www.lets-assist.com/help");
    onRouterTransitionStart("https://elsewhere.invalid/home");
    onRouterTransitionStart("http://[invalid");
    for (const flag of ["yes", "1"]) {
      navigator.doNotTrack = flag;
      onRouterTransitionStart("/faq");
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(init).not.toHaveBeenCalled();
    navigator.doNotTrack = "0";
    onRouterTransitionStart("/help?token=fake");
    onRouterTransitionStart("/home");
    await new Promise<void>((resolve) => setImmediate(resolve));
    onRouterTransitionStart("/");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(init).toHaveBeenCalledTimes(1);
    const [token, config] = init.mock.calls[0];
    expect(token).toEqual(values.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN);
    expect(config.api_host).toBe(values.NEXT_PUBLIC_POSTHOG_HOST);
    expect(config.autocapture).toBe(false);
    expect(config.capture_pageview).toBe("history_change");
    expect(typeof config.before_send).toBe("function");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (priorWindow) Object.defineProperty(globalThis, "window", priorWindow);
    else Reflect.deleteProperty(globalThis, "window");
    mock.restore();
  }
});
