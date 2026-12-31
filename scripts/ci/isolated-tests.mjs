import { execFile } from "node:child_process";
import { availableParallelism } from "node:os";

export function testWorkers(
  value = process.env.LETS_ASSIST_TEST_WORKERS,
  cpus = availableParallelism(),
) {
  if (value === undefined)
    return Math.min(4, Math.max(1, Math.floor(cpus / 2)));
  if (!/^[1-4]$/u.test(value))
    throw new Error(
      "LETS_ASSIST_TEST_WORKERS must be a whole number from 1 to 4.",
    );
  return Number(value);
}

// Each module mock and minimal DOM still gets its own process. Keep the
// ordinary batch, named safety groups and filesystem harnesses sequential.
// Stop taking work on failure and drain the in-flight children before exiting.
export async function runQueue(files, workers, execute, signal) {
  let next = 0;
  let failure;
  async function work() {
    while (!failure && !signal.aborted && next < files.length) {
      const file = files[next++];
      try {
        await execute(file, signal);
      } catch (error) {
        failure ??=
          error instanceof Error ? error : new Error("Isolated test failed.");
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(workers, files.length) }, work),
  );
  signal.throwIfAborted();
  if (failure) throw failure;
}

export async function runIsolated(files, { args, env, workers, scope }) {
  if (!files.length) return;
  const controller = new AbortController();
  const stop = () =>
    controller.abort(new Error("Isolated test run interrupted."));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  const execute = (file, signal) =>
    new Promise((resolve, reject) => {
      // One bounded buffer per stream keeps output readable when workers finish
      // together. A buffer overflow is reported as a test failure.
      execFile(
        "bun",
        ["--no-env-file", ...args, `./${file}`],
        {
          env,
          signal,
          encoding: "utf8",
          maxBuffer: 8 * 1024 * 1024,
        },
        (error, stdout, stderr) => {
          console.log(`\n[test] mock-isolated ${scope} test: ${file}`);
          if (stdout) process.stdout.write(stdout);
          if (stderr) process.stderr.write(stderr);
          if (error)
            reject(
              new Error(
                `${file} failed (${error.signal || error.code || "unknown exit"}).`,
              ),
            );
          else resolve();
        },
      );
    });
  try {
    await runQueue(files, workers, execute, controller.signal);
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
