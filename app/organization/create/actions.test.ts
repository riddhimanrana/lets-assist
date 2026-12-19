import { beforeEach, describe, expect, mock, test } from "bun:test";
import sharp from "sharp";

mock.module("server-only", () => ({}));
mock.module("next/cache", () => ({ revalidatePath: () => {} }));

// The database independently enforces the reserved paths and creator quota.
// The action should reject invalid requests before it starts provisioning.
type AuthUser = { id: string; app_metadata?: Record<string, unknown> } | null;

let authUser: AuthUser = { id: "user-1" };
let profileTrustedMember: boolean | null = true;
let trustedMemberAppStatus: boolean | null = null;
let existingUsernames = new Set<string>();
const provisionCalls: Array<Record<string, unknown>> = [];
let provisionFault: { code: string; message: string } | null = null;
let replays = false;
let collisions = 0;
let malformed = false;
let offline = false;

let createdId = "fc191000-0000-4000-8000-000000000011";
const imageCalls: string[] = [];
let committedLogo: string | null = null;
let organizationsSelectCalls = 0;

function serverClient() {
  return {
    storage: {
      from: () => {
        throw new Error("Browser Storage must not upload logos");
      },
    },
    async rpc(name: string, args: { p_user: string }) {
      expect(name).toBe("is_trusted_member");
      expect(authUser?.id).toBe(args.p_user);
      return { data: profileTrustedMember === true, error: null };
    },
    from(table: string) {
      if (table === "trusted_member") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data:
                  trustedMemberAppStatus === null
                    ? null
                    : { status: trustedMemberAppStatus },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "organizations") {
        return {
          select: () => ({
            eq: (_column: string, value: string) => ({
              maybeSingle: async () => {
                organizationsSelectCalls += 1;
                return {
                  data: existingUsernames.has(value)
                    ? { username: value }
                    : null,
                  error: null,
                };
              },
            }),
          }),
          update: ({ logo_url }: { logo_url: string }) => ({
            eq: () => ({
              is: () => ({
                select: () => ({
                  maybeSingle: async () => {
                    committedLogo = logo_url;
                    imageCalls.push("commit");
                    return { data: { id: createdId }, error: null };
                  },
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`serverClient: unexpected table ${table}`);
    },
  };
}

function adminClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "create_organization_with_admin") {
        provisionCalls.push(args);
        if (offline) throw Error("untrusted network message");
        if (collisions-- > 0)
          return {
            error: {
              code: "23505",
              message: "organizations_join_code_unique_idx",
            },
          };
        if (provisionFault) return { error: provisionFault };
        return {
          error: null,
          data: malformed
            ? { id: createdId }
            : { id: createdId, created: !replays, hasLogo: false },
        };
      }
      expect(name).toBe("reserve_public_image_cleanup");
      expect(args.p_actor).toBe(authUser!.id);
      expect(args.p_owner).toBe(createdId);
      imageCalls.push("reserve");
      return { error: null };
    },
    storage: {
      from: (bucket: string) => ({
        getPublicUrl: (path: string) => ({
          data: {
            publicUrl: `https://storage.example.test/storage/v1/object/public/${bucket}/${path}`,
          },
        }),
        upload: async (_path: string, bytes: Buffer) => {
          expect(bucket).toBe("organization-logos");
          expect((await sharp(bytes).metadata()).format).toBe("webp");
          imageCalls.push("upload");
          return { error: null };
        },
      }),
    },
    from(table: string) {
      throw new Error("Unexpected independent admin write to " + table);
    },
  };
}

mock.module("@/lib/supabase/auth-helpers", () => ({
  getAuthUser: async () => ({ user: authUser, error: null }),
}));
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => serverClient(),
}));
mock.module("@/lib/supabase/admin", () => ({
  getAdminClient: () => adminClient(),
}));

const { createOrganization, checkOrgUsername } = await import("./actions");

const baseCreateData = {
  name: "Test Organization",
  description: "A description that is long enough to pass validation.",
  website: "",
  type: "nonprofit" as const,
  logoUrl: null,
  createdBy: "user-1",
};

beforeEach(() => {
  authUser = { id: "user-1" };
  profileTrustedMember = true;
  trustedMemberAppStatus = null;
  existingUsernames = new Set();
  provisionCalls.length = 0;
  provisionFault = null;
  replays = false;
  collisions = 0;
  malformed = false;
  offline = false;
  createdId = "fc191000-0000-4000-8000-000000000011";
  imageCalls.length = 0;
  committedLogo = null;
  organizationsSelectCalls = 0;
});

describe("checkOrgUsername", () => {
  test("reports every reserved slug spelling as unavailable without querying the database", async () => {
    for (const value of ["create", "CREATE", " join ", "Join"]) {
      expect(await checkOrgUsername(value)).toBe(false);
    }
    expect(organizationsSelectCalls).toBe(0);
  });

  test("reports an available, non-reserved username as available", async () => {
    expect(await checkOrgUsername("acme-nonprofit")).toBe(true);
    expect(organizationsSelectCalls).toBe(1);
  });

  test("reports a taken, non-reserved username as unavailable", async () => {
    existingUsernames.add("taken-org");
    expect(await checkOrgUsername("taken-org")).toBe(false);
  });

  test("rejects every invalid format without querying the database", async () => {
    for (const value of [
      "ab",
      "a".repeat(33),
      ".abc",
      "abc.",
      "ab..cd",
      "with space",
      "abc😀",
      `ab${String.fromCodePoint(0x1d400)}`,
    ]) {
      expect(await checkOrgUsername(value)).toBe(false);
    }
    expect(organizationsSelectCalls).toBe(0);
  });
});

describe("createOrganization reserved-slug enforcement", () => {
  test("denies an untrusted caller before creating an organization", async () => {
    profileTrustedMember = false;
    const result = await createOrganization({
      ...baseCreateData,
      username: "acme-nonprofit",
    });
    expect(result.error).toContain("Only Trusted Members");
    expect(provisionCalls).toHaveLength(0);
  });

  test("preserves the accepted application fallback", async () => {
    profileTrustedMember = false;
    trustedMemberAppStatus = true;
    const result = await createOrganization({
      ...baseCreateData,
      username: "acme-nonprofit",
    });
    expect(result.error).toBeUndefined();
    expect(provisionCalls).toHaveLength(1);
  });

  test("refuses the reserved username 'create' with a truthful error and never inserts", async () => {
    const result = await createOrganization({
      ...baseCreateData,
      username: "create",
    });

    expect(result).toEqual({
      error: "That username is reserved and can't be used",
    });
    expect(provisionCalls).toHaveLength(0);
  });

  test("refuses a case/whitespace variant of a reserved username", async () => {
    const result = await createOrganization({
      ...baseCreateData,
      username: "  JOIN  ",
    });

    expect(result).toEqual({
      error: "That username is reserved and can't be used",
    });
    expect(provisionCalls).toHaveLength(0);
  });

  test("does not misreport a reserved username as merely taken", async () => {
    // "already taken" would be false: the slug was never claimed by another
    // organization, so the error must name the actual reason.
    const result = await createOrganization({
      ...baseCreateData,
      username: "create",
    });
    expect(result.error).not.toBe("Username is already taken");
  });

  test("an ordinary, available username is still accepted and inserted", async () => {
    const result = await createOrganization({
      ...baseCreateData,
      username: "acme-nonprofit",
    });

    expect(result.success).toBe(true);
    expect(provisionCalls).toHaveLength(1);
    expect(provisionCalls[0]).toMatchObject({
      p_username: "acme-nonprofit",
      p_show_members_publicly: false,
      p_actor: authUser!.id,
      p_join_code: expect.stringMatching(/^\d{6}$/u),
    });
    expect(result.organizationId).toBe(createdId);
  });

  test("a direct Server Action call rejects ASCII, length, dot, and astral violations before insert", async () => {
    for (const username of [
      "ab",
      "a".repeat(33),
      ".abc",
      "abc.",
      "ab..cd",
      "slash/name",
      "abc😀",
      `ab${String.fromCodePoint(0x1d400)}`,
    ]) {
      const result = await createOrganization({
        ...baseCreateData,
        username,
      });
      expect(result.error).toBeString();
      expect(result.error).not.toBe("Username is already taken");
    }
    expect(provisionCalls).toHaveLength(0);
  });

  test("an unauthenticated caller is rejected before the reserved-slug check runs", async () => {
    authUser = null;
    const result = await createOrganization({
      ...baseCreateData,
      username: "create",
    });
    expect(result).toEqual({
      error: "You must be logged in to create an organization",
    });
  });
});

test("organization creation uploads a decoded logo through server Storage after reservation", async () => {
  createdId = "fc181000-0000-4000-8000-000000000001";
  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const result = await createOrganization({
    ...baseCreateData,
    username: "image-test-org",
    logoUrl: `data:image/png;base64,${png.toString("base64")}`,
  });
  expect(result.success).toBe(true);
  expect(result.logoWarning).toBeUndefined();
  expect(result.logoUrl).toBe(committedLogo);
  expect(committedLogo).toContain(`${createdId}.`);
  expect(imageCalls).toEqual(["reserve", "upload", "commit"]);
});

const submitted = {
  ...baseCreateData,
  username: "acme-nonprofit",
  requestId: "f0031000-0000-4000-8000-000000000001",
};

test("the provider receives one actor-bound submission with normalized fields", async () => {
  const result = await createOrganization({
    ...submitted,
    website: "club.example.org",
    showMembersPublicly: true,
  });
  expect(result.success).toBe(true);
  expect(provisionCalls).toHaveLength(1);
  expect(provisionCalls[0]).toMatchObject({
    p_actor: "user-1",
    p_request_id: submitted.requestId,
    p_show_members_publicly: true,
    p_website: "https://club.example.org",
  });
  expect(organizationsSelectCalls).toBe(0);
});

test("only join-code collisions get bounded retries with the identical request ID", async () => {
  collisions = 2;
  expect((await createOrganization(submitted)).success).toBe(true);
  expect(provisionCalls).toHaveLength(3);
  expect(
    provisionCalls.every((args) => args.p_request_id === submitted.requestId),
  ).toBe(true);
  provisionCalls.length = 0;
  collisions = 6;
  expect((await createOrganization(submitted)).error).toBeTruthy();
  expect(provisionCalls).toHaveLength(5);
});

test("a lost reply can be reconciled without repeating the logo upload or overwriting another setting", async () => {
  offline = true;
  const payload = {
    ...submitted,
    logoUrl: "data:image/png;base64,not-uploaded",
  };
  expect((await createOrganization(payload)).error).toContain("confirm");
  expect(provisionCalls).toHaveLength(1);
  offline = false;
  replays = true;
  const retry = await createOrganization(payload);
  expect(retry.recovered).toBe(true);
  expect(retry.logoWarning).toContain("settings");
  expect(provisionCalls[1]?.p_request_id).toBe(provisionCalls[0]?.p_request_id);
  expect(imageCalls).toEqual([]);
});

test("quota, conflict and malformed results never claim success or expose provider text", async () => {
  for (const [code, part] of [
    ["PT429", "14 days"],
    ["PT409", "earlier submission"],
    ["42501", "access"],
    ["23505", "taken"],
    ["unrecognized", "confirm"],
  ]) {
    provisionFault = {
      code,
      message: "organizations_username_key private-message",
    };
    const result = await createOrganization(submitted);
    expect(result.error).toContain(part);
    expect(result.error).not.toContain("private-message");
    expect(result.success).not.toBe(true);
  }
  provisionFault = null;
  malformed = true;
  expect((await createOrganization(submitted)).error).toContain("confirm");
  expect(provisionCalls).toHaveLength(6);
});

test("another account, unsafe website and bad submission metadata are rejected before provisioning", async () => {
  for (const invalid of [
    { website: "javascript:bad" },
    { createdBy: "another" },
    { name: " " },
    { description: " " },
    { requestId: "wrong" },
    { autoJoinDomain: "example.org" },
  ]) {
    expect(
      (await createOrganization({ ...submitted, ...invalid })).error,
    ).toBeTruthy();
  }
  expect(provisionCalls).toHaveLength(0);
});
