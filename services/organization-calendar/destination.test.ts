import { afterAll, beforeEach, expect, mock, test } from "bun:test";
mock.module("server-only", () => ({}));
let row: {
  state: string | null;
  calendar_id: string | null;
  operation_id: string | null;
  legacy_id: string | null;
  owner_user_id?: string;
  connection_id?: string;
};
let proof: "owned" | "missing" | "unconfirmed";
let failClaim: boolean;
let failFinish: boolean;
const rpc = mock(async (name: string, args: Record<string, unknown>) => {
  if (name === "complete_organization_calendar_destination") {
    if (failFinish) return { data: null, error: {} };
    row.state = String(args.p_outcome);
    row.calendar_id = args.p_calendar_id as string | null;
    return { data: { ...row }, error: null };
  }
  if (failClaim) return { data: null, error: {} };
  if (args.p_verified_calendar_id)
    row = {
      ...row,
      state: "ready",
      calendar_id: String(args.p_verified_calendar_id),
    };
  const create =
    args.p_allow_create === true &&
    [null, "ready", "rejected"].includes(row.state);
  if (create)
    row = {
      ...row,
      state: "provisioning",
      calendar_id: null,
      operation_id: "ab000000-0000-4000-8000-000000000001",
    };
  return { data: { ...row, should_create: create }, error: null };
});
const account = "owner@example.test";
const connectionId = "11000000-0000-4000-8000-000000000001";
const binding = mock(async () => ({
  id: connectionId,
  calendar_email: account,
}));
const connectionStore = {
  ...(await import("@/lib/auth/google-oauth-connection-store")),
};
mock.module("@/lib/auth/google-oauth-connection-store", () => ({
  ...connectionStore,
  getGoogleOAuthConnectionForBinding: binding,
}));
const { verifyOwnedLegacyCalendar } =
  await import("@/services/personal-calendar/destination");
const ownership = mock<typeof verifyOwnedLegacyCalendar>(async () => proof);
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => ({ rpc }),
}));
mock.module("@/services/personal-calendar/destination", () => ({
  verifyOwnedLegacyCalendar: ownership,
}));
const { ensureDurableOrganizationCalendar } = await import("./destination");
const options = {
  userId: "actor",
  organizationId: "org",
  accessToken: "fictional",
  calendarName: "Fictional organization",
};
beforeEach(() => {
  row = { state: null, calendar_id: null, operation_id: null, legacy_id: null };
  proof = "owned";
  failClaim = false;
  failFinish = false;
  rpc.mockClear();
  ownership.mockReset().mockImplementation(async () => proof);
  binding.mockClear();
  binding.mockResolvedValue({ id: connectionId, calendar_email: account });
});
afterAll(() => mock.restore());
test("reserves before provider creation and saves the calendar before success", async () => {
  const fetcher = mock(async (_url: unknown, init?: RequestInit) => {
    expect(row.state).toBe("provisioning");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeDefined();
    return Response.json({ id: "created@example.test" });
  });
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: "created@example.test", created: true });
  expect(row.state).toBe("ready");
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: "created@example.test", created: false });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test.each([408, 429, 500, 503])(
  "ambiguous HTTP%d blocks a second creation",
  async (status) => {
    const fetcher = mock(async () => new Response(null, { status }));
    expect(
      await ensureDurableOrganizationCalendar(
        options,
        fetcher as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(row.state).toBe("unknown_outcome");
    expect(
      await ensureDurableOrganizationCalendar(
        options,
        fetcher as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);
test("lost completion persists the claim and never recreates on retry", async () => {
  failFinish = true;
  const fetcher = mock(async () =>
    Response.json({ id: "created@example.test" }),
  );
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(row.state).toBe("provisioning");
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test("claim failure prevents provider writes", async () => {
  failClaim = true;
  const fetcher = mock(async () =>
    Response.json({ id: "created@example.test" }),
  );
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
test("verified legacy identity is adopted with compare-and-swap", async () => {
  row.legacy_id = "legacy@example.test";
  const fetcher = mock(async () => Response.json({}));
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: "legacy@example.test", created: false });
  expect(rpc.mock.calls.at(-1)?.[1].p_verified_calendar_id).toBe(
    "legacy@example.test",
  );
  expect(fetcher).not.toHaveBeenCalled();
});
test("canonical identity wins over a changed compatibility config", async () => {
  row = {
    ...row,
    state: "ready",
    calendar_id: "canonical@example.test",
    legacy_id: "changed@example.test",
  };
  expect(await ensureDurableOrganizationCalendar(options)).toEqual({
    calendarId: "canonical@example.test",
    created: false,
  });
  expect(ownership.mock.calls[0][1]).toBe("canonical@example.test");
});
test("uncertain ownership cannot adopt or replace", async () => {
  row.legacy_id = "legacy@example.test";
  proof = "unconfirmed";
  const fetcher = mock(async () => Response.json({}));
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
});
test("confirmed missing destination passes the precise prior identity to claim", async () => {
  row.legacy_id = "missing@example.test";
  proof = "missing";
  const fetcher = mock(async () => Response.json({ id: "new@example.test" }));
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: "new@example.test", created: true });
  expect(rpc.mock.calls[1][1].p_replace_calendar_id).toBe(
    "missing@example.test",
  );
});
test.each([{}, { id: "primary" }, { id: "../escape" }])(
  "malformed successful response remains uncertain: %j",
  async (payload) => {
    const fetcher = mock(async () => Response.json(payload));
    expect(
      await ensureDurableOrganizationCalendar(
        options,
        fetcher as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(row.state).toBe("unknown_outcome");
  },
);

test("a confirmed rejected creation can retry after credentials are repaired", async () => {
  const fetcher = mock(async () => new Response(null, { status: 403 }));
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(row.state).toBe("rejected");
  fetcher.mockResolvedValue(Response.json({ id: "repaired@example.test" }));
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      fetcher as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: "repaired@example.test", created: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

const recordedId = "0123abc@group.calendar.google.com";
const calendar = {
  id: recordedId,
  kind: "calendar#calendar",
  dataOwner: account,
};
const googleAccount = { email: account, verified_email: true };

function recordedCalendar() {
  row = {
    ...row,
    state: "ready",
    calendar_id: recordedId,
    legacy_id: recordedId,
    owner_user_id: options.userId,
    connection_id: connectionId,
  };
  proof = "unconfirmed";
}

function providerReads(metadata: unknown, identity: unknown) {
  return mock(async (url: string | URL | Request, init?: RequestInit) => {
    expect(init?.headers).toEqual({ Authorization: "Bearer fictional" });
    expect(init?.cache).toBe("no-store");
    expect(init?.redirect).toBe("error");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    if (String(url) === "https://www.googleapis.com/oauth2/v2/userinfo") {
      return Response.json(identity);
    }
    expect(new URL(String(url)).pathname).toBe(
      "/calendar/v3/calendars/" + encodeURIComponent(recordedId),
    );
    return Response.json(metadata);
  });
}

test("reuses a recorded secondary calendar when Calendar List cannot confirm ownership", async () => {
  recordedCalendar();
  ownership.mockImplementationOnce(verifyOwnedLegacyCalendar);
  const confirmed = providerReads(calendar, googleAccount);
  const reads = mock(
    async (url: string | URL | Request, init?: RequestInit) => {
      const request = new URL(String(url));
      if (
        request.pathname ===
        "/calendar/v3/users/me/calendarList/" + encodeURIComponent(recordedId)
      )
        return new Response(null, { status: 401 });
      if (
        request.pathname.startsWith("/calendar/v3/calendars/") &&
        !request.search
      )
        return Response.json(calendar);
      return confirmed(url, init);
    },
  );
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      reads as unknown as typeof fetch,
    ),
  ).toEqual({ calendarId: recordedId, created: false });
  expect(binding).toHaveBeenCalledWith(
    options.userId,
    {
      purpose: "organization_calendar",
      organizationId: options.organizationId,
      pluginKey: null,
    },
    { useServiceRole: true },
  );
  expect(reads).toHaveBeenCalledTimes(2);
  expect(ownership).not.toHaveBeenCalled();
  expect(confirmed).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls.at(-1)?.[1]).toEqual({
    p_actor: options.userId,
    p_organization: options.organizationId,
  });
});

test.each([
  [{ ...calendar, id: "other@group.calendar.google.com" }, googleAccount],
  [{ ...calendar, dataOwner: "other@example.test" }, googleAccount],
  [{ ...calendar, kind: "calendar#calendarListEntry" }, googleAccount],
  [{ ...calendar, dataOwner: undefined }, googleAccount],
  [calendar, { ...googleAccount, email: "other@example.test" }],
  [calendar, { ...googleAccount, verified_email: false }],
])(
  "ambiguous Calendar metadata or token identity preserves the existing destination",
  async (metadata, identity) => {
    recordedCalendar();
    const reads = providerReads(metadata, identity);
    expect(
      await ensureDurableOrganizationCalendar(
        options,
        reads as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
  },
);

test("a changed connection or an unadopted legacy ID cannot use recorded owner proof", async () => {
  recordedCalendar();
  const reads = providerReads(calendar, googleAccount);
  binding.mockResolvedValue({ id: "reconnected", calendar_email: account });
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      reads as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(1);
  row = { ...row, calendar_id: null, state: null, legacy_id: recordedId };
  binding.mockClear();
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      reads as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(binding).not.toHaveBeenCalled();
  expect(reads).not.toHaveBeenCalled();
});

test("changing the canonical owner during Google readback prevents reuse", async () => {
  recordedCalendar();
  const reads = providerReads(calendar, googleAccount);
  const changed = async (url: string | URL | Request, init?: RequestInit) => {
    const response = await reads(url, init);
    row.owner_user_id = "other";
    return response;
  };
  expect(
    await ensureDurableOrganizationCalendar(
      options,
      changed as unknown as typeof fetch,
    ),
  ).toBeNull();
  expect(rpc.mock.calls).toHaveLength(2);
  expect(rpc.mock.calls[1][1]).toEqual({
    p_actor: options.userId,
    p_organization: options.organizationId,
  });
});
