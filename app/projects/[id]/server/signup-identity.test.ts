import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { PDFDocument } from "pdf-lib";

// The project's waiver document as Storage holds it. An e-signature is only
// accepted once its placement is proven against these actual bytes.
const waiverSourcePdf = await (async () => {
  const document = await PDFDocument.create();
  document.addPage([612, 792]);
  return document.save();
})();
const waiverSourceDownloads: string[] = [];

type Op = { method: string; args: unknown[] };
type TableCall = { table: string; ops: Op[] };
type RpcCall = { name: string; params: Record<string, unknown> };

type TableHandler = (ops: Op[]) => Record<string, unknown>;
type RpcHandler = (params: Record<string, unknown>) => Record<string, unknown>;

const tableCalls: TableCall[] = [];
const rpcCalls: RpcCall[] = [];
let tableHandlers: Record<string, TableHandler> = {};
let rpcHandlers: Record<string, RpcHandler> = {};
let pendingChallenge = false;
let failedSession = false;
let sessionUser: {
  id: string;
  email?: string;
  user_metadata?: { full_name?: string };
} | null = null;
let projectRecord: Record<string, unknown> = {};
let emailOutcome = "accepted";
const sentEmails: Record<string, unknown>[] = [];
let waiverDefinitionRecord: Record<string, unknown> | null = null;

const CHAINABLE = [
  "select",
  "insert",
  "update",
  "delete",
  "upsert",
  "eq",
  "in",
  "not",
  "ilike",
  "order",
  "limit",
  "gte",
];

function makeClient() {
  const from = (table: string) => {
    const ops: Op[] = [];
    const builder: Record<string, unknown> = {};

    for (const method of CHAINABLE) {
      builder[method] = (...args: unknown[]) => {
        ops.push({ method, args });
        return builder;
      };
    }

    const settle = () => {
      tableCalls.push({ table, ops });
      return tableHandlers[table]?.(ops) ?? { data: null, error: null };
    };

    builder.maybeSingle = async () => settle();
    builder.single = async () => settle();
    builder.then = (
      onFulfilled?: (value: unknown) => unknown,
      onRejected?: (reason: unknown) => unknown,
    ) => Promise.resolve(settle()).then(onFulfilled, onRejected);

    return builder;
  };

  return {
    from,
    rpc: async (name: string, params: Record<string, unknown>) => {
      rpcCalls.push({ name, params });
      return rpcHandlers[name]?.(params) ?? { data: null, error: null };
    },
    auth: {
      getUser: async () => ({ data: { user: sessionUser }, error: null }),
    },
    storage: {
      from: (bucket: string) => ({
        download: async (path: string) => {
          waiverSourceDownloads.push(`${bucket}/${path}`);
          return {
            data: new Blob([waiverSourcePdf.slice()], {
              type: "application/pdf",
            }),
            error: null,
          };
        },
        upload: async () => ({ error: null }),
        remove: async () => ({ error: null }),
        copy: async () => ({ error: null }),
        getPublicUrl: () => ({ data: { publicUrl: "https://local.test/x" } }),
      }),
    },
  };
}

mock.module("@/lib/supabase/server", () => ({
  createClient: async () => makeClient(),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => makeClient(),
}));
mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({
    user: sessionUser,
    requiresMfa: pendingChallenge,
    signedOut: !sessionUser && !pendingChallenge && !failedSession,
    error: failedSession ? new Error("unavailable") : null,
  }),
}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));
mock.module("next/headers", () => ({
  headers: async () => new Map<string, string>(),
}));
mock.module("@/services/email", () => ({
  sendEmail: async (params: Record<string, unknown>) => {
    sentEmails.push(params);
    return { outcome: emailOutcome };
  },
}));
let registeredHook = false;
const eventLog: Array<{ signupId: string; inserts: number }> = [];
mock.module("@/lib/plugins/platform-registry", () => ({
  hasProjectHook: (name: string) => registeredHook && name === "onSignup",
  getPlatformPlugin: (key: string) =>
    key === "fixture" ? { lifecycle: { onSignup: async () => {} } } : undefined,
}));
mock.module("@/lib/plugins/lifecycle", () => ({
  runPluginOnSignup: async (_plugin: unknown, input: { signupId: string }) => {
    eventLog.push({
      signupId: input.signupId,
      inserts: signupInserts().length,
    });
  },
}));
mock.module("@/lib/plugins/resolve-org-plugins", () => ({
  resolveOrganizationPlugins: async () => [{ key: "fixture" }],
}));
mock.module("@/lib/turnstile", () => ({
  isTurnstileTokenRequired: () => false,
  verifyTurnstileToken: async () => true,
}));
mock.module("@/app/projects/[id]/server/access", () => ({
  getProject: async () => ({ project: projectRecord, error: null }),
  getProjectWaiver: async () => ({ definition: waiverDefinitionRecord }),
  canCurrentUserManageProject: async () => false,
}));

const { signUpForProject } = await import("./signup");

const OPEN_SLOT = {
  oneTime: {
    date: "2099-06-01",
    startTime: "09:00",
    endTime: "12:00",
    volunteers: 5,
  },
};

function baseProject(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    title: "Signup Fixture",
    location: "Local",
    event_type: "oneTime",
    verification_method: "manual",
    status: "upcoming",
    workflow_status: "published",
    require_login: false,
    pause_signups: false,
    organization_id: null,
    schedule: OPEN_SLOT,
    enable_volunteer_comments: false,
    waiver_required: false,
    waiver_allow_upload: true,
    waiver_disable_esignature: false,
    restrict_to_org_domains: false,
    ...overrides,
  };
}

const WAIVER_SOURCE_PATH =
  "project_waivers/11111111-1111-4111-8111-111111111111/source.pdf";

/** A waiver project whose source document really exists in Storage. */
function waiverProject(overrides: Record<string, unknown> = {}) {
  return baseProject({
    waiver_required: true,
    waiver_pdf_storage_path: WAIVER_SOURCE_PATH,
    ...overrides,
  });
}

function insertedSignup() {
  return {
    data: [
      {
        signup_id: "22222222-2222-4222-8222-222222222222",
        anonymous_signup_id: null,
        waiver_signature_id: "33333333-3333-4333-8333-333333333333",
        outcome: "inserted",
        slot_capacity: 5,
        active_count: 0,
      },
    ],
    error: null,
  };
}

const SESSION = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  email: "member@verified.test",
  user_metadata: { full_name: "Verified Member" },
};

const GUEST_PAYLOAD = {
  name: "Guest Volunteer",
  email: "guest@allowed.test",
};

const TYPED_WAIVER = {
  signatureType: "typed" as const,
  signatureText: "Verified Member",
  signerName: "Someone Else",
  signerEmail: "spoofed@allowed.test",
};

const signupInserts = () =>
  rpcCalls.filter((call) => call.name === "insert_project_signup_with_waiver");

const deleteCalls = () =>
  tableCalls.filter((call) =>
    call.ops.some((op) => op.method === "delete" || op.method === "update"),
  );

beforeEach(() => {
  pendingChallenge = false;
  failedSession = false;
  registeredHook = false;
  eventLog.length = 0;
  tableCalls.length = 0;
  rpcCalls.length = 0;
  waiverSourceDownloads.length = 0;
  sessionUser = null;
  projectRecord = baseProject();
  emailOutcome = "accepted";
  sentEmails.length = 0;
  waiverDefinitionRecord = null;
  tableHandlers = {
    projects: () => ({ data: projectRecord, error: null }),
    project_signups: () => ({ data: null, error: null, count: 0 }),
    profiles: () => ({ data: null, error: null }),
    user_emails: () => ({ data: [], error: null }),
    anonymous_signups: () => ({ data: null, error: null }),
    organization_members: () => ({ data: null, error: null }),
  };
  rpcHandlers = {
    check_email_exists: () => ({ data: false, error: null }),
    insert_project_signup_with_waiver: () => insertedSignup(),
  };
});

afterEach(() => {
  // No refusal or success path may ever compensate with a signup delete.
  expect(
    deleteCalls().filter((call) => call.table === "project_signups"),
  ).toEqual([]);
});

describe("signUpForProject actor derivation", () => {
  test("an MFA challenge or unavailable account cannot fall back to guest signup", async () => {
    for (const challenge of [true, false]) {
      pendingChallenge = challenge;
      failedSession = !challenge;
      const result = await signUpForProject(
        projectRecord.id as string,
        "oneTime",
        GUEST_PAYLOAD,
      );
      expect(result.error).toMatch(/sign in again/i);
      expect(rpcCalls).toEqual([]);
      expect(tableCalls).toEqual([]);
      expect(sentEmails).toEqual([]);
    }
  });

  test("a signed-in caller submitting a guest payload is refused before any write", async () => {
    sessionUser = SESSION;

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
    );

    expect(result.error).toMatch(/signed in/iu);
    expect(rpcCalls).toEqual([]);
    expect(tableCalls).toEqual([]);
  });

  test("a signed-in caller cannot use a guest email to pass the domain gate", async () => {
    sessionUser = { ...SESSION, email: "member@blocked.test" };
    projectRecord = baseProject({
      restrict_to_org_domains: true,
      organization: { allowed_email_domains: ["allowed.test"] },
      organization_id: "44444444-4444-4444-8444-444444444444",
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      { ...GUEST_PAYLOAD, email: "insider@allowed.test" },
    );

    expect(result.error).toMatch(/signed in/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("a signed-in caller off the allowed domain is refused without a write", async () => {
    sessionUser = { ...SESSION, email: "member@blocked.test" };
    projectRecord = baseProject({
      restrict_to_org_domains: true,
      organization: { allowed_email_domains: ["allowed.test"] },
      organization_id: "44444444-4444-4444-8444-444444444444",
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
    );

    expect(result.error).toMatch(/restricted to users/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("a signed-in caller on a verified secondary domain is accepted", async () => {
    sessionUser = { ...SESSION, email: "member@blocked.test" };
    projectRecord = baseProject({
      restrict_to_org_domains: true,
      organization: { allowed_email_domains: ["allowed.test"] },
      organization_id: "44444444-4444-4444-8444-444444444444",
    });
    tableHandlers.user_emails = () => ({
      data: [{ email: "member@allowed.test" }],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
    );

    expect(result.success).toBe(true);
    expect(signupInserts()).toHaveLength(1);
    expect(
      tableCalls.filter((call) => call.table === "organization_members"),
    ).toHaveLength(0);
  });
});

test("a registered hook sees exactly the committed signup and is skipped on a database refusal", async () => {
  sessionUser = SESSION;
  registeredHook = true;
  projectRecord = baseProject({
    organization_id: "44444444-4444-4444-8444-444444444444",
  });
  tableHandlers.organization_members = () => ({
    data: { role: "member" },
    error: null,
  });
  expect(
    (await signUpForProject(projectRecord.id as string, "oneTime")).success,
  ).toBe(true);
  expect(eventLog).toEqual([
    { signupId: insertedSignup().data[0].signup_id, inserts: 1 },
  ]);
  rpcHandlers.insert_project_signup_with_waiver = () => ({
    data: null,
    error: { message: "refused" },
  });
  const failed = await signUpForProject(projectRecord.id as string, "oneTime");
  expect(failed.success).toBeFalsy();
  expect(eventLog).toHaveLength(1);
});

describe("signUpForProject waiver boundary", () => {
  test("a waiver project refuses a signed-in signup with no signature", async () => {
    sessionUser = SESSION;
    projectRecord = baseProject({ waiver_required: true });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
    );

    expect(result.error).toMatch(/requires a waiver signature/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("the evidence travels inside the one capacity-checked transaction", async () => {
    sessionUser = SESSION;
    projectRecord = waiverProject();

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      undefined,
      undefined,
      TYPED_WAIVER,
    );

    expect(result.success).toBe(true);
    // The placement was proven against the stored source before the insert.
    expect(waiverSourceDownloads).toEqual([
      `waiver-uploads/${WAIVER_SOURCE_PATH}`,
    ]);

    const inserts = signupInserts();
    expect(inserts).toHaveLength(1);

    const params = inserts[0].params;
    expect(params.p_user_id).toBe(SESSION.id);
    expect(params.p_anonymous_id).toBeNull();
    expect(params.p_anonymous_profile).toBeNull();

    const waiver = params.p_waiver as Record<string, unknown>;
    expect(waiver.signature_type).toBe("typed");
    // The verified session address wins over the submitted signer address.
    expect(waiver.signer_email).toBe(SESSION.email);
    expect(waiver).not.toHaveProperty("project_id");
    expect(waiver).not.toHaveProperty("signup_id");
    expect(waiver).not.toHaveProperty("user_id");
    expect(waiver.waiver_pdf_storage_path).toBe(WAIVER_SOURCE_PATH);
  });

  test("an e-signature on a project with no waiver document never reaches the database", async () => {
    sessionUser = SESSION;
    projectRecord = baseProject({ waiver_required: true });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      undefined,
      undefined,
      TYPED_WAIVER,
    );

    expect(result.success).toBeUndefined();
    expect(result.error).toMatch(/waiver document is not available/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("a database refusal surfaces its mapped message and leaves nothing behind", async () => {
    sessionUser = SESSION;
    projectRecord = waiverProject();
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: null,
          anonymous_signup_id: null,
          waiver_signature_id: null,
          outcome: "waiver_required",
          slot_capacity: 5,
          active_count: 0,
        },
      ],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      undefined,
      undefined,
      TYPED_WAIVER,
    );

    expect(result.error).toBe(
      "This project requires a waiver signature before signing up.",
    );
    expect(result.success).toBeUndefined();
    expect(signupInserts()).toHaveLength(1);
  });

  test("a staged project refusal is reported without leaking provider text", async () => {
    sessionUser = SESSION;
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: null,
          anonymous_signup_id: null,
          waiver_signature_id: null,
          outcome: "project_unpublished",
          slot_capacity: 5,
          active_count: 0,
        },
      ],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
    );

    expect(result.error).toBe("This project is not open for signups yet.");
  });

  test("a thrown provider fault is reported generically", async () => {
    sessionUser = SESSION;
    rpcHandlers.insert_project_signup_with_waiver = () => {
      throw new Error("connection to 10.0.0.7 refused: password=hunter2");
    };

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
    );

    expect(result.error).toBe("An error occurred during signup");
    expect(JSON.stringify(result)).not.toMatch(/hunter2|10\.0\.0\.7/u);
  });
});

describe("signUpForProject waiver signature type policy", () => {
  const DEFINITION_ID = "66666666-6666-4666-8666-666666666666";
  const definition = () => ({
    id: DEFINITION_ID,
    signers: [
      { role_key: "volunteer", label: "Volunteer", required: true },
      { role_key: "guardian", label: "Parent/Guardian", required: true },
    ],
    fields: [],
  });
  const multiSigner = (roles: string[]) => ({
    signatureType: "multi-signer" as const,
    definitionId: DEFINITION_ID,
    payload: {
      signers: roles.map((role_key) => ({
        role_key,
        method: "typed" as const,
        data: "Verified Member",
        timestamp: "2026-03-01T20:15:00.000Z",
      })),
      fields: {},
    },
  });
  const attempt = (waiver: Parameters<typeof signUpForProject>[4]) =>
    signUpForProject(
      projectRecord.id as string,
      "oneTime",
      undefined,
      undefined,
      waiver,
    );

  test.each(["typed", "draw"] as const)(
    "a %s signature cannot satisfy a project that has a waiver definition",
    async (signatureType) => {
      sessionUser = SESSION;
      projectRecord = baseProject({
        waiver_required: true,
        waiver_definition_id: DEFINITION_ID,
      });
      waiverDefinitionRecord = definition();

      const result = await attempt({
        signatureType,
        signatureText: "Verified Member",
        signatureImageDataUrl: "data:image/png;base64,AAAA",
      });

      expect(result.error).toMatch(/signed in the signing form/iu);
      expect(signupInserts()).toEqual([]);
    },
  );

  test.each(["typed", "draw", "multi-signer"] as const)(
    "a %s signature is refused when e-signatures are disabled",
    async (signatureType) => {
      sessionUser = SESSION;
      projectRecord = baseProject({
        waiver_required: true,
        waiver_disable_esignature: true,
      });

      const result = await attempt(
        signatureType === "multi-signer"
          ? multiSigner(["volunteer"])
          : {
              signatureType,
              signatureText: "Verified Member",
              signatureImageDataUrl: "data:image/png;base64,AAAA",
            },
      );

      expect(result.error).toMatch(/printed and signed waiver/iu);
      expect(signupInserts()).toEqual([]);
    },
  );

  test("an unknown signature type is refused", async () => {
    sessionUser = SESSION;
    projectRecord = baseProject({ waiver_required: true });

    const result = await attempt({
      signatureType: "stamp",
    } as unknown as Parameters<typeof signUpForProject>[4]);

    expect(result.error).toMatch(/not supported/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("a multi-signer payload missing a required signer is refused", async () => {
    sessionUser = SESSION;
    projectRecord = baseProject({
      waiver_required: true,
      waiver_definition_id: DEFINITION_ID,
    });
    waiverDefinitionRecord = definition();

    const result = await attempt(multiSigner(["volunteer"]));

    expect(result.error).toMatch(
      /Required signature missing for: Parent\/Guardian/u,
    );
    expect(signupInserts()).toEqual([]);
  });

  test("a project that points at a definition is never signed without it", async () => {
    sessionUser = SESSION;
    projectRecord = baseProject({
      waiver_required: true,
      waiver_definition_id: DEFINITION_ID,
    });
    waiverDefinitionRecord = null;

    const result = await attempt(multiSigner(["volunteer", "guardian"]));

    expect(result.error).toBe("Failed to load waiver configuration");
    expect(signupInserts()).toEqual([]);
  });
});

describe("signUpForProject guest flow", () => {
  test("a guest signup creates its identity inside the same transaction", async () => {
    sessionUser = null;
    projectRecord = baseProject({ verification_method: "signup-only" });
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: "22222222-2222-4222-8222-222222222222",
          anonymous_signup_id: "55555555-5555-4555-8555-555555555555",
          waiver_signature_id: null,
          outcome: "inserted",
          slot_capacity: 5,
          active_count: 0,
        },
      ],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
    );

    expect(result.success).toBe(true);
    expect(result.needsConfirmation).toBe(false);
    expect(result.anonymousSignupId).toBeUndefined();
    expect(result.confirmationDelivery).toBe("accepted");
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({
      to: GUEST_PAYLOAD.email,
      subject: "Your Let's Assist guest signup is confirmed",
      type: "transactional",
      idempotencyKey: "anonymous-signup/22222222-2222-4222-8222-222222222222",
      react: { props: { alreadyConfirmed: true, minimalReceipt: true } },
    });
    const receipt = sentEmails[0].react as {
      props: { anonymousProfileUrl: string };
    };
    const url = new URL(receipt.props.anonymousProfileUrl);
    expect(url.pathname).toBe(
      "/anonymous/55555555-5555-4555-8555-555555555555",
    );
    expect(url.searchParams.get("token")).toBeTruthy();
    expect(url.searchParams.has("link")).toBe(false);

    const params = signupInserts()[0].params;
    expect(params.p_user_id).toBeNull();
    expect(params.p_anonymous_id).toBeNull();
    expect(params.p_anonymous_profile).toMatchObject({
      email: GUEST_PAYLOAD.email,
      name: GUEST_PAYLOAD.name,
      confirmed: true,
    });
    expect(
      tableCalls.filter(
        (call) =>
          call.table === "anonymous_signups" &&
          call.ops.some((op) => op.method === "insert"),
      ),
    ).toEqual([]);
  });

  test("a new guest on a waiver project without a signature never reaches the database", async () => {
    sessionUser = null;
    projectRecord = baseProject({ waiver_required: true });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
    );

    expect(result.error).toMatch(/requires a waiver signature/iu);
    expect(signupInserts()).toEqual([]);
  });

  test("a guest waiver signature is recorded under the gated guest address", async () => {
    sessionUser = null;
    projectRecord = waiverProject();
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: "22222222-2222-4222-8222-222222222222",
          anonymous_signup_id: "55555555-5555-4555-8555-555555555555",
          waiver_signature_id: "33333333-3333-4333-8333-333333333333",
          outcome: "inserted",
          slot_capacity: 5,
          active_count: 0,
        },
      ],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
      undefined,
      TYPED_WAIVER,
    );

    expect(result.success).toBe(true);

    const waiver = signupInserts()[0].params.p_waiver as Record<
      string,
      unknown
    >;
    expect(waiver.signer_email).toBe(GUEST_PAYLOAD.email);
  });

  test("a guest capacity refusal writes nothing at all", async () => {
    sessionUser = null;
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: null,
          anonymous_signup_id: null,
          waiver_signature_id: null,
          outcome: "slot_full",
          slot_capacity: 5,
          active_count: 5,
        },
      ],
      error: null,
    });

    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
    );

    expect(result.error).toBe(
      "This slot just filled up. Please choose another time.",
    );
    expect(
      tableCalls.filter(
        (call) =>
          call.table === "anonymous_signups" &&
          call.ops.some((op) => op.method === "insert"),
      ),
    ).toEqual([]);
  });
});

describe("guest confirmation delivery status", () => {
  test("receipt failure does not revoke a confirmed guest spot", async () => {
    projectRecord = baseProject({ verification_method: "signup-only" });
    emailOutcome = "definitive_failure";
    rpcHandlers.insert_project_signup_with_waiver = () => ({
      data: [
        {
          signup_id: "22222222-2222-4222-8222-222222222222",
          anonymous_signup_id: "55555555-5555-4555-8555-555555555555",
          outcome: "inserted",
        },
      ],
      error: null,
    });
    const result = await signUpForProject(
      projectRecord.id as string,
      "oneTime",
      GUEST_PAYLOAD,
    );
    expect(result).toMatchObject({
      success: true,
      needsConfirmation: false,
      confirmationDelivery: "definitive_failure",
    });
    expect(signupInserts()).toHaveLength(1);
    expect(sentEmails).toHaveLength(1);
  });

  for (const outcome of [
    "accepted",
    "skipped",
    "definitive_failure",
    "retryable_pre_send",
    "unknown_outcome",
  ] as const) {
    test(`saved signup reports ${outcome} without discarding the signup`, async () => {
      emailOutcome = outcome;
      rpcHandlers.insert_project_signup_with_waiver = () => ({
        data: [
          {
            signup_id: "22222222-2222-4222-8222-222222222222",
            anonymous_signup_id: "55555555-5555-4555-8555-555555555555",
            waiver_signature_id: null,
            outcome: "inserted",
            slot_capacity: 5,
            active_count: 0,
          },
        ],
        error: null,
      });
      const result = await signUpForProject(
        projectRecord.id as string,
        "oneTime",
        GUEST_PAYLOAD,
      );
      expect(result.success).toBe(true);
      expect(result.needsConfirmation).toBe(true);
      expect(result.anonymousSignupId).toBe(
        "55555555-5555-4555-8555-555555555555",
      );
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0]).toMatchObject({
        react: { props: { alreadyConfirmed: false, minimalReceipt: false } },
      });
      expect(result.confirmationDelivery).toBe(outcome);
      expect(signupInserts()).toHaveLength(1);
    });
  }
});
