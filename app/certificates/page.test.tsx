import { beforeEach, expect, mock, test } from "bun:test";
import { createClient } from "@supabase/supabase-js";
import { renderToStaticMarkup } from "react-dom/server";
import type { CertificatesListProps } from "./_components/certificate-hours";

const viewer = {
  id: "viewer",
  email: "viewer@local.test",
  user_metadata: { full_name: "  River Guest  ", private_notes: "omit" },
};
let account: "active" | "anonymous" | "mfa";
let denied: boolean;
let reads: URL[];
let calls: unknown[];
let listed: CertificatesListProps[];
const rows = Array.from({ length: 1047 }, (_, i) => ({
  id: String(i).padStart(5, "0"),
  project_title: "Fictional shift",
  project_timezone: "Asia/Tokyo",
}));
const db = createClient("https://fixture.invalid", "synthetic", {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
  global: {
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        reads.push(url);
        const params = url.searchParams;
        const after = params.get("id")?.slice(3);
        if (after && denied)
          return Response.json(
            { code: "42501", message: "fictional internal error" },
            { status: 403 },
          );
        const exact = new Headers(init?.headers)
          .get("prefer")
          ?.includes("count=exact");
        const matches = rows.filter((row) => !after || row.id > after);
        const page = matches.slice(0, Number(params.get("limit") ?? 0));
        return Response.json(page, {
          headers: {
            "Content-Range":
              "0-" + (page.length - 1) + "/" + (exact ? matches.length : "*"),
          },
        });
      },
      { preconnect: () => {} },
    ),
  },
});
mock.module("@/lib/supabase/server", () => ({ createClient: async () => db }));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async (options: unknown) => {
    calls.push(options);
    return {
      user: account === "anonymous" ? null : viewer,
      requiresMfa: account === "mfa",
      error: null,
    };
  },
}));
mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
  redirect: (path: string) => {
    throw new Error("redirect:" + path);
  },
}));
mock.module("./CertificatesList", () => ({
  CertificatesList: (props: CertificatesListProps) => {
    listed.push(props);
    return <p>Hours list</p>;
  },
}));
const { default: CertificatesPage } = await import("./page");
beforeEach(() => {
  account = "active";
  denied = false;
  reads = [];
  calls = [];
  listed = [];
});

test("every certificate page is scoped to the viewer, even beyond the response cap", async () => {
  expect(renderToStaticMarkup(await CertificatesPage())).toContain(
    "Hours list",
  );
  expect(calls).toEqual([{ sensitive: true, checkMfa: true }]);
  expect(reads.map((url) => url.searchParams.get("id"))).toEqual([
    null,
    "gt.00499",
    "gt.00999",
  ]);
  for (const url of reads) {
    expect(url.pathname).toBe("/rest/v1/user_certificate_read_model");
    const params = url.searchParams;
    expect(params.get("user_id")).toBe("eq.viewer");
    expect(params.get("limit")).toBe("500");
    expect(params.get("order")).toBe("id.asc");
    expect(params.get("select")).not.toContain("*");
    expect(params.get("select")).toContain("credited_minutes");
  }
  expect(listed[0].user).toEqual({ name: "River Guest", email: viewer.email });
  expect(listed[0].certificates).toHaveLength(1047);
  expect(listed[0].certificates.at(-1)).toMatchObject({
    id: "01046",
    project_title: "Fictional shift",
    projects: { project_timezone: "Asia/Tokyo" },
  });
});
test("losing read access midway hides partial totals and offers a safe retry", async () => {
  denied = true;
  const html = renderToStaticMarkup(await CertificatesPage());
  expect(reads).toHaveLength(2);
  expect(listed).toHaveLength(0);
  expect(html).toContain('role="alert"');
  expect(html).toContain("Try again");
  expect(html).not.toContain("fictional internal error");
});
test("sign in or complete MFA before requesting any service records", async () => {
  account = "anonymous";
  await expect(CertificatesPage()).rejects.toThrow(
    "redirect:/login?redirect=/certificates",
  );
  account = "mfa";
  await expect(CertificatesPage()).rejects.toThrow(
    "redirect:/auth/mfa?redirect=/certificates",
  );
  expect(reads).toHaveLength(0);
});
