import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createConnection } from "node:net";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const legacyOrigin = "http://127.0.0.1:4111";
export const candidateOrigin = "http://127.0.0.1:4112";
const appOrigins = new Set([legacyOrigin, candidateOrigin]);

export async function verifyLegacyClosed(
  port = Number(new URL(legacyOrigin).port),
) {
  const socket = createConnection({ host: "127.0.0.1", port });
  try {
    await new Promise((resolve, reject) => {
      socket.once("connect", () =>
        reject(new Error("Legacy application is still reachable.")),
      );
      socket.once("error", (error) => {
        if (error.code === "ECONNREFUSED") resolve();
        else reject(error);
      });
      socket.setTimeout(3000, () =>
        reject(new Error("Legacy listener shutdown could not be verified.")),
      );
    });
  } finally {
    socket.destroy();
  }
}

// Delay the second real PostgREST request. Both the first commit and the SMTP
// acceptance have already happened. No Supabase or provider result is synthesized.
export async function branchRelay(upstream) {
  const gates = new Map();
  function hold(kind) {
    assert.ok(!gates.has(kind));
    const reached = Promise.withResolvers();
    const released = Promise.withResolvers();
    let calls = 0;
    const gate = {
      entered: reached.promise,
      release: () => released.resolve(),
      get calls() {
        return calls;
      },
      async wait() {
        calls++;
        reached.resolve();
        await released.promise;
      },
    };
    gates.set(kind, gate);
    return gate;
  }
  const server = createServer(async (req, res) => {
    try {
      const origin = req.headers.origin;
      if (origin && !appOrigins.has(origin)) {
        res.writeHead(403).end();
        return;
      }
      if (
        !/^\/(auth|rest|storage)\/v1\//u.test(req.url) ||
        req.url.includes("\\")
      ) {
        res.writeHead(404).end();
        return;
      }
      const target = new URL(req.url, upstream);
      assert.equal(target.origin, upstream);
      if (origin) res.setHeader("Access-Control-Allow-Origin", origin);
      if (req.method === "OPTIONS") {
        res.setHeader(
          "Access-Control-Allow-Headers",
          req.headers["access-control-request-headers"] || "",
        );
        res.setHeader(
          "Access-Control-Allow-Methods",
          "GET,HEAD,POST,PATCH,PUT,DELETE,OPTIONS",
        );
        res.writeHead(204).end();
        return;
      }
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      if (
        req.method === "PATCH" &&
        target.pathname === "/rest/v1/organization_invitations"
      ) {
        const patch = JSON.parse(body.toString());
        if (patch.status === "accepted") await gates.get("legacy")?.wait();
        if (patch.email_delivery_status === "sent")
          await gates.get("email")?.wait();
        if (patch.status === "cancelled") await gates.get("cancel")?.wait();
      }
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (
          typeof value === "string" &&
          ![
            "host",
            "connection",
            "transfer-encoding",
            "content-length",
            "accept-encoding",
            "cookie",
            "origin",
          ].includes(name)
        )
          headers.set(name, value);
      }
      const reply = await fetch(target, {
        method: req.method,
        headers,
        body: body.length ? body : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(60000),
      });
      for (const [key, value] of reply.headers) {
        if (
          ![
            "access-control-allow-origin",
            "transfer-encoding",
            "content-length",
            "content-encoding",
            "connection",
            "set-cookie",
          ].includes(key)
        )
          res.setHeader(key, value);
      }
      res.writeHead(reply.status).end(Buffer.from(await reply.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    hold,
    async close() {
      for (const gate of gates.values()) gate.release();
      const closed = once(server, "close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

export async function startApp(cwd, origin, mode, config) {
  assert.ok(appOrigins.has(origin));
  // Allowlist the child environment. No Management token, Google refresh
  // credential, repository deploy key or ambient provider configuration.
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    CI: "true",
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SITE_URL: origin,
    NEXT_PUBLIC_SUPABASE_URL: config.relay.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: config.branch.publishable,
    SUPABASE_SECRET_KEY: config.branch.service,
    EXPECTED_NON_PRODUCTION_SUPABASE_PROJECT_REF: config.ref,
    TURNSTILE_BYPASS: "true",
    NEXT_PUBLIC_TURNSTILE_BYPASS: "true",
    EMAIL_TRANSPORT: "mailpit",
    MAILPIT_HOST: "127.0.0.1",
    MAILPIT_SMTP_PORT: "1025",
    MAILPIT_FROM_EMAIL: "rehearsal@local.test",
    CONTACT_IMPORT_USE_JOBS: "false",
    CRON_SECRET: config.cron,
    ENCRYPTION_KEY: config.encryption,
    ORG_SHEET_SYNC_WORKER_ENABLED: "true",
    ORG_CALENDAR_SYNC_WORKER_ENABLED: "true",
    ...(mode && { ORGANIZATION_ENROLLMENT_MODE: mode }),
  };
  const app = spawn(
    "node",
    [
      join(cwd, "node_modules/next/dist/bin/next"),
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      new URL(origin).port,
    ],
    { cwd, env, detached: true, stdio: "ignore" },
  );
  let exited = false;
  app.on("exit", () => {
    exited = true;
  });
  async function close() {
    if (!exited) {
      try {
        process.kill(-app.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
      for (let i = 0; !exited && i < 100; i++) await delay(100);
      if (!exited) {
        const done = once(app, "exit");
        process.kill(-app.pid, "SIGKILL");
        await done;
      }
    }
  }
  try {
    for (let i = 0; i < 120 && !exited; i++) {
      const res = await fetch(origin + "/login", {
        redirect: "manual",
        signal: AbortSignal.timeout(90000),
      }).catch(() => null);
      if (res?.status === 200) return { origin, close };
      if (res && res.status >= 500) break;
      await delay(1000);
    }
    throw new Error("The isolated Next.js application did not start.");
  } catch (error) {
    await close();
    throw error;
  }
}
