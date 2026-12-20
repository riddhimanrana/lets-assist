import { beforeEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

type QueryResult = { data: unknown; error: unknown };
type Props = Record<string, unknown>;

const JOIN_CODE = "023456";
const organization = {
  id: "organization-1",
  name: "Fictional Volunteers",
  username: "fictional-volunteers",
  logo_url: null,
};

const state: {
  user: { id: string } | null;
  lookup: QueryResult;
  authReads: number;
  lookups: { table: string; filter: unknown[] }[];
  confirmations: Props[];
  signInCards: Props[];
} = {
  user: { id: "viewer" },
  lookup: { data: organization, error: null },
  authReads: 0,
  lookups: [],
  confirmations: [],
  signInCards: [],
};

mock.module("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`redirect:${path}`);
  },
  useRouter: () => ({
    refresh: () => {
      throw new Error("Unexpected automatic refresh");
    },
  }),
}));
mock.module("./JoinConfirmation", () => ({
  default: (props: Props) => {
    state.confirmations.push(props);
    return <div data-stub="join-confirmation" />;
  },
}));
mock.module("./JoinSignInCard", () => ({
  default: (props: Props) => {
    state.signInCards.push(props);
    return <div data-stub="join-sign-in-card" />;
  },
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      expect(table).toBe("organization_members");
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
      };
      return q;
    },
    auth: {
      getUser: async () => {
        state.authReads += 1;
        return { data: { user: state.user }, error: null };
      },
    },
  }),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (...filter: unknown[]) => ({
          maybeSingle: async () => {
            state.lookups.push({ table, filter });
            return state.lookup;
          },
          single: async () => {
            throw new Error("The join lookup must use maybeSingle");
          },
        }),
      }),
    }),
  }),
}));

const { default: JoinOrganizationPage } = await import("./page");

const load = (search: Record<string, string | undefined>) =>
  JoinOrganizationPage({ searchParams: Promise.resolve(search) });
const render = async () =>
  renderToStaticMarkup(await load({ code: JOIN_CODE }));

describe("organization join lookup errors", () => {
  beforeEach(() => {
    state.user = { id: "viewer" };
    state.lookup = { data: organization, error: null };
    state.authReads = 0;
    state.lookups = [];
    state.confirmations = [];
    state.signInCards = [];
  });

  test("a failed lookup shows the error and retry without joining", async () => {
    state.lookup = {
      data: null,
      error: {
        code: "08006",
        message: `fictional failure for join_code=eq.${JOIN_CODE}`,
      },
    };
    const logged: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };

    const html = await render().finally(() => {
      console.error = originalError;
    });

    expect(html).toContain('role="alert"');
    expect(html).toContain("We couldn&#x27;t check this join link");
    expect(html).toContain(">Try again</button>");
    expect(html).not.toContain("join-confirmation");
    expect(html).not.toContain("join-sign-in-card");
    expect(html).not.toContain(JOIN_CODE);
    expect(html).not.toContain("fictional failure");
    expect(state.confirmations).toEqual([]);
    expect(state.signInCards).toEqual([]);
    expect(state.lookups).toHaveLength(1);

    expect(logged).toHaveLength(1);
    const diagnostics = JSON.stringify(logged);
    expect(diagnostics).not.toContain(JOIN_CODE);
    expect(diagnostics).not.toContain("fictional failure");
  });

  test("a failed lookup shows the same error to a signed-out visitor", async () => {
    state.user = null;
    state.lookup = {
      data: null,
      error: { code: "57014", message: "fictional statement timeout" },
    };

    const html = await render();

    expect(html).toContain("We couldn&#x27;t check this join link");
    expect(state.confirmations).toEqual([]);
    expect(state.signInCards).toEqual([]);
  });

  test("a retired link lets the visitor enter a replacement code", async () => {
    state.lookup = { data: null, error: null };
    const html = await render();
    expect(html).toContain("latest code");
    expect(html).toContain("Review organization");
    expect(html).not.toContain(JOIN_CODE);
    expect(state.confirmations).toEqual([]);
  });

  test("codes scoped to another organization cannot open a confirmation", async () => {
    const html = renderToStaticMarkup(
      await load({ code: JOIN_CODE, org: "someone-else" }),
    );
    expect(html).toContain("latest code");
    expect(html).not.toContain(organization.name);
    expect(state.confirmations).toEqual([]);
  });

  test("missing, malformed and repeated codes offer code entry without reading any capability", async () => {
    for (const value of [
      undefined,
      "",
      "12345",
      "abc",
      [JOIN_CODE, JOIN_CODE],
    ]) {
      const html = renderToStaticMarkup(
        await JoinOrganizationPage({
          searchParams: Promise.resolve({ code: value }),
        }),
      );
      expect(html).toContain("Review organization");
      expect(html).not.toContain(JOIN_CODE);
    }
    expect(state.authReads).toBe(0);
    expect(state.lookups).toEqual([]);
  });

  test("a signed-in visitor with a valid code still reaches the join step", async () => {
    const html = await render();

    expect(html).toContain("join-confirmation");
    expect(html).not.toContain('role="alert"');
    expect(state.confirmations).toEqual([
      {
        membershipStatus: null,
        email: undefined,
        code: JOIN_CODE,
        userId: "viewer",
        organization,
      },
    ]);
    expect(state.lookups).toEqual([
      { table: "organizations", filter: ["join_code", JOIN_CODE] },
    ]);
  });

  test("a signed-out visitor with a valid code still gets the sign-in prompt", async () => {
    state.user = null;

    const html = await render();

    expect(html).toContain("join-sign-in-card");
    expect(html).not.toContain("join-confirmation");
    expect(state.signInCards).toEqual([{ organization, joinCode: JOIN_CODE }]);
    expect(state.confirmations).toEqual([]);
  });
});
