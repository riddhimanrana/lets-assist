import { file, serve, spawn, YAML } from "bun";
import { expect, test } from "bun:test";

for (const worker of [
  "generate-recurring-projects",
  "data-exports",
  "project-feedback-followups",
]) {
  test(`${worker} manual recovery requires confirmed Production work or an empty queue`, async () => {
    const workflow = YAML.parse(
      await file(
        new URL(`../../.github/workflows/${worker}.yml`, import.meta.url),
      ).text(),
    );
    const job = Object.values(workflow.jobs)[0];
    const call = job.steps.find((step) => step.name.startsWith("Call "));
    let completion;
    const server = serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        const headers = completion
          ? { "x-lets-assist-worker-completion": completion }
          : {};
        return Response.json({ enabled: true }, { headers });
      },
    });
    try {
      for (const [value, status] of [
        ["production/completed", 0],
        ["production/empty_queue", 0],
        ["unconfirmed", 1],
        ["development/completed", 1],
        [undefined, 1],
      ]) {
        completion = value;
        const command = spawn(["bash", "-c", call.run], {
          env: {
            PATH: process.env.PATH,
            CRON_BASE_URL: server.url.origin,
            CRON_TOKEN: "fictional-local-token",
            VERCEL_AUTOMATION_BYPASS_SECRET: "synthetic-local-bypass",
            HTTP_METHOD: job.env.HTTP_METHOD,
            ENDPOINT_PATH: job.env.ENDPOINT_PATH,
            GITHUB_WORKFLOW: "local-fixture",
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        const debug = await Promise.all([
          new Response(command.stdout).text(),
          new Response(command.stderr).text(),
        ]);
        expect(await command.exited, debug.join("\n")).toBe(status);
      }
    } finally {
      await server.stop(true);
    }
  }, 20_000);
}
