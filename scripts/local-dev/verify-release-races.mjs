// Only called by the opt-in disposable database rehearsal at 748 through 750.
// No provider URLs, env files, or externally supplied SQL.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const owner = "ab100000-0000-4000-8000-000000000001";
const project = "ab100000-0000-4000-8000-000000000002";
const actor = "ab100000-0000-4000-8000-000000000003";
const key = "project_" + project + "_cover_a.png";
const account = `SET LOCAL request.jwt.claims='{"sub":"${owner}","role":"authenticated"}';
SET LOCAL ROLE authenticated;`;
const service = `SET LOCAL request.jwt.claims='{"role":"service_role"}';
SET LOCAL ROLE service_role;`;

// Hold a transaction open until PostgreSQL itself reports that the other
// session is blocked by this exact writer. Timing alone is not evidence.
async function race(
  env,
  query,
  first,
  second,
  { end = "COMMIT", holdUntilTimeout = false } = {},
) {
  const sessions = [];
  function start(name, sql) {
    const child = spawn("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1"], {
      env: { ...env, PGAPPNAME: name },
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 17000,
    });
    const state = { child, out: "", err: "", closed: once(child, "close") };
    sessions.push(state);
    child.stdout.on("data", (chunk) => (state.out += chunk));
    child.stderr.on("data", (chunk) => (state.err += chunk));
    child.stdin.on("error", () => {
      /* the exit status and stderr are checked below */
    });
    child.stdin.write(
      "BEGIN; SET LOCAL statement_timeout='12s'; SET LOCAL idle_in_transaction_session_timeout='12s';\n" +
        sql +
        "\n",
    );
    return state;
  }
  async function observe(condition) {
    const until = Date.now() + 5000;
    for (let pause = 10; Date.now() < until; pause = Math.min(100, 2 * pause)) {
      for (const s of sessions)
        if (s.child.exitCode !== null)
          assert.fail("Session exited before the lock check: " + s.err);
      if (query("SELECT EXISTS(" + condition + ")") === "t") return;
      await delay(pause);
    }
    assert.fail("Could not confirm the expected PostgreSQL lock state.");
  }
  try {
    const left = start("release-race-first", first);
    await observe(
      "SELECT 1 FROM pg_stat_activity WHERE application_name='release-race-first' AND state='idle in transaction'",
    );
    const right = start("release-race-second", second);
    right.child.stdin.end("COMMIT;\n");
    await observe(`SELECT 1 FROM pg_stat_activity a JOIN pg_stat_activity b
      ON a.pid=ANY(pg_blocking_pids(b.pid))
      WHERE a.application_name='release-race-first'
      AND b.application_name='release-race-second'`);
    if (holdUntilTimeout) await right.closed;
    left.child.stdin.end(end + ";\n");
    assert.equal((await left.closed)[0], 0, left.err);
    const [code] = await right.closed;
    return { code, output: right.out.trim(), error: right.err };
  } finally {
    for (const s of sessions) if (s.child.exitCode === null) s.child.kill();
    await Promise.allSettled(sessions.map((s) => s.closed));
  }
}

export async function verifyBusyStorage(env, query, sql) {
  const contention = await race(
    env,
    query,
    "LOCK TABLE storage.objects IN ACCESS SHARE MODE;",
    sql.replace(/^BEGIN;\s*/u, "").replace(/COMMIT;\s*$/u, ""),
    { holdUntilTimeout: true },
  );
  assert.equal(contention.code, 3);
  assert.match(contention.error, /lock timeout/u);
  assert.equal(
    query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
    "748",
  );
  assert.equal(
    query(
      "SELECT pg_catalog.pg_get_functiondef('app_private.guard_project_asset_object_delete()'::regprocedure) LIKE '%v_name_project%'",
    ),
    "t",
  );
  console.log(
    "Busy Storage stopped the migration at its lock timeout with the 748 ledger and guard intact.",
  );
}

const fixture = `
    INSERT INTO auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
    VALUES ('${owner}','authenticated','authenticated','race-owner@local.test','{}','{}'),
      ('${actor}','authenticated','authenticated','race-admin@local.test','{"is_super_admin":true}','{}');
    INSERT INTO public.projects(id,creator_id,title,location,description,event_type,verification_method,schedule,require_login)
    VALUES ('${project}','${owner}','Release race','Local','Synthetic','oneTime','manual',
      '{"oneTime":{"date":"2090-10-01","startTime":"09:00","endTime":"10:00","volunteers":5}}',true);
    ${account}
    INSERT INTO storage.objects(bucket_id,name,owner,owner_id,metadata)
    VALUES ('project-images','${key}','${owner}','${owner}','{"size":"32768"}');`;

// Exercise the previous editor's unprivileged exact-key access, including
// a signed-in manager who owns the file. Leave no rows on the predecessor.
export function verifyProjectStorageAccess(query, version) {
  assert.equal(
    query("SELECT count(*) FROM supabase_migrations.schema_migrations"),
    String(version),
  );
  const match = `(bucket_id,name) IN (('project-images','${key}'),('project-documents','project_${project}_a.pdf'))`;
  const actual = query(`BEGIN; ${fixture}
    INSERT INTO storage.objects(bucket_id,name,owner,owner_id)
    VALUES ('project-documents','project_${project}_a.pdf','${owner}','${owner}');
    SELECT count(*) FROM storage.objects WHERE ${match};
    WITH edited AS (
      UPDATE storage.objects SET metadata='{"size":1}' WHERE ${match} RETURNING id
    ) SELECT count(*) FROM edited;
    SET LOCAL storage.allow_delete_query='true';
    WITH removed AS (
      DELETE FROM storage.objects WHERE ${match} RETURNING id
    ) SELECT count(*) FROM removed;
    ROLLBACK;`);
  assert.equal(actual, version === 748 ? "0\n0\n0" : "2\n0\n2");
  console.log(
    "Verified organizer insert, visibility, replacement denial and detached removal at " +
      version +
      ".",
  );
}

export async function verifyReleaseRaces(env, query) {
  assert.equal(
    query("SELECT max(version) FROM supabase_migrations.schema_migrations"),
    "20261219022737",
  );
  query(`BEGIN; ${fixture} COMMIT;`);
  const inventory = readFileSync(
    new URL("../production/project-storage-inventory.sql", import.meta.url),
    "utf8",
  );
  const storageTotals = () => query(`BEGIN READ ONLY; ${inventory} ROLLBACK;`);
  assert.equal(storageTotals(), "project-images|unlinked|1|32768|0");
  const link = `${account}
    UPDATE public.projects SET cover_image_url='https://local.test/storage/v1/object/public/project-images/${key}'
    WHERE id='${project}';`;
  const remove = `${account}
    SET LOCAL storage.allow_delete_query='true';
    DELETE FROM storage.objects WHERE bucket_id='project-images' AND name='${key}';`;
  const stillLinked = await race(env, query, link, remove);
  assert.equal(stillLinked.code, 3);
  assert.match(stillLinked.error, /project_asset_referenced/u);
  assert.equal(storageTotals(), "project-images|linked|1|32768|0");
  assert.equal(
    query(`SELECT count(*) FROM storage.objects WHERE name='${key}'`),
    "1",
  );
  query(
    `UPDATE public.projects SET cover_image_url=NULL WHERE id='${project}'`,
  );
  const removed = await race(env, query, remove, link);
  assert.equal(removed.code, 3);
  assert.match(removed.error, /project_asset_unavailable/u);
  assert.equal(storageTotals(), "");
  assert.equal(
    query(
      `SELECT cover_image_url IS NULL FROM public.projects WHERE id='${project}'`,
    ),
    "t",
  );
  assert.equal(
    query(`SELECT count(*) FROM storage.objects WHERE name='${key}'`),
    "0",
  );
  console.log(
    "Concurrent project edits preserved the committed reference or the committed removal in both orders.",
  );

  const pending = `${service}
    INSERT INTO public.trusted_member(id,user_id,name,email) VALUES
      ('${owner}','${owner}','Synthetic Applicant','race-owner@local.test');`;
  const grant = `${service} SELECT public.grant_trusted_membership('${actor}','${owner}');`;
  const count = `SELECT count(*) FROM public.notifications WHERE user_id='${owner}' AND action_url='/trusted-member'`;
  const commit = await race(env, query, pending, grant);
  assert.equal(commit.code, 0, commit.error);
  assert.equal(commit.output, "exists");
  assert.equal(
    query(
      `SELECT status IS NULL FROM public.trusted_member WHERE user_id='${owner}'`,
    ),
    "t",
  );
  assert.equal(query(count), "0");
  query(
    `BEGIN; ${service} DELETE FROM public.trusted_member WHERE user_id='${owner}'; COMMIT;`,
  );
  const rollback = await race(env, query, pending, grant, { end: "ROLLBACK" });
  assert.equal(rollback.code, 0, rollback.error);
  assert.equal(rollback.output, "added");
  assert.equal(
    query(`SELECT status FROM public.trusted_member WHERE user_id='${owner}'`),
    "t",
  );
  assert.equal(query(`BEGIN; ${grant} COMMIT;`), "exists");
  assert.equal(query(count), "1");
  console.log(
    "Concurrent trusted grants kept a pending application, recovered a rollback and sent one in-app notification.",
  );

  // Simulate two devices recording the same checkout. One session holds
  // the project lock and the other must return exactly the first timestamp.
  const signupId = "ab100000-0000-4000-8000-000000000006";
  query(`BEGIN; SET LOCAL TIME ZONE 'UTC';
    UPDATE public.projects SET workflow_status='published',project_timezone='UTC',
      schedule=jsonb_build_object('oneTime',jsonb_build_object('date',to_char(now()-interval '1h','YYYY-MM-DD'),
        'startTime',to_char(now()-interval '1h','HH24:MI'),'endTime',to_char(now()+interval '1h','HH24:MI'),'volunteers',5))
      WHERE id='${project}';
    INSERT INTO public.project_signups(id,project_id,user_id,status,check_in_time,schedule_id) VALUES
    ('${signupId}','${project}','${actor}','attended',now()-interval '10 min','oneTime'); COMMIT;`);
  const finish = `SELECT public.record_organizer_attendance('${owner}','${project}','${signupId}','check_out')`;
  const checkedOut = await race(
    env,
    query,
    `${service} ${finish};`,
    `${service} ${finish};`,
  );
  assert.equal(checkedOut.code, 0, checkedOut.error);
  const result = JSON.parse(checkedOut.output.trim());
  assert.equal(result.outcome, "already_recorded");
  assert.equal(result.signupId, signupId);
  assert.equal(result.action, "check_out");
  assert.equal(
    result.recordedAt,
    query(
      `SELECT to_jsonb(check_out_time)#>>'{}' FROM public.project_signups WHERE id='${signupId}'`,
    ),
  );
  console.log(
    "Concurrent organizer checkouts returned one stored server timestamp.",
  );

  const create = (requestSuffix, username, code) => `${service}
    SELECT public.create_organization_with_admin('${owner}',
      'ab100000-0000-4000-8000-00000000000${requestSuffix}', 'Synthetic club',
      '${username}', 'A local synthetic club.', NULL, 'school', '${code}', false)->>'created';`;
  const submission = create(4, "race-founders", "920101");
  const collision = await race(
    env,
    query,
    submission,
    create(5, "race-second", "920102"),
  );
  assert.equal(collision.code, 3, collision.error);
  assert.match(collision.error, /organization creation limit reached/u);
  const retry = await race(
    env,
    query,
    submission,
    create(4, "race-founders", "920103"),
  );
  assert.equal(retry.code, 0, retry.error);
  assert.equal(retry.output, "false");
  assert.equal(
    query(`SELECT count(*),count(m.id),min(o.join_code)
      FROM public.organizations o LEFT JOIN public.organization_members m ON m.organization_id=o.id
        AND m.user_id=o.created_by AND m.role='admin' AND m.status='active'
      WHERE o.created_by='${owner}'`),
    "1|1|920101",
  );
  console.log(
    "Concurrent organization requests preserved one group, one active admin and the original join code.",
  );
  await verifyApplicationInboxes(env, query);
}

// Require PostgreSQL to observe the lock wait for all three outcomes. The
// last writer changes the reviewer role after its own application is queued.
async function verifyApplicationInboxes(env, query) {
  const prefix = "df190011-0000-4000-8000-00000000000";
  const submit = (number) => {
    const id = prefix + number;
    return `SET LOCAL request.jwt.claims='{"sub":"${id}","role":"authenticated"}';
      SET LOCAL ROLE authenticated;
      INSERT INTO public.trusted_member(user_id,name,email,reason)
        VALUES ('${id}','Local applicant','review-race-${number}@local.test','A synthetic application');`;
  };
  const totals = () =>
    query(`
    SELECT count(*),coalesce(sum((data->>'count')::integer),0)
    FROM public.notifications WHERE user_id='${actor}' AND read=false
      AND data->>'batchKey'='trusted_member_application';`);
  query(`INSERT INTO auth.users (id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
      SELECT ('${prefix}' || i)::uuid,'authenticated','authenticated',
             'review-race-' || i || '@local.test','{}','{}' FROM generate_series(1,5) i;`);
  assert.equal(totals(), "0|0");

  const first = await race(env, query, submit(1), submit(2));
  assert.equal(first.code, 0, first.error);
  assert.equal(
    totals(),
    "1|2",
    "two new applications must share one unread alert",
  );

  const duplicate = await race(env, query, submit(3), submit(3));
  assert.equal(duplicate.code, 3, duplicate.error);
  assert.match(duplicate.error, /duplicate key value/u);
  assert.equal(
    totals(),
    "1|3",
    "a simultaneous retry must not be counted twice",
  );

  const revoke = await race(
    env,
    query,
    `${submit(4)} RESET ROLE;
     UPDATE auth.users SET raw_app_meta_data='{}' WHERE id='${actor}';`,
    submit(5),
  );
  assert.equal(revoke.code, 0, revoke.error);
  assert.equal(
    totals(),
    "1|4",
    "the waiting insert must recheck reviewer access",
  );
  assert.equal(
    query(`SELECT count(*) FROM public.trusted_member
    WHERE user_id::text LIKE '${prefix}%' AND status IS NULL`),
    "5",
  );
  console.log(
    "Concurrent applications shared one unread alert, counted a retry once and rechecked a revoked reviewer.",
  );
}
