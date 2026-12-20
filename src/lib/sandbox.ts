import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { CommandExitError, Sandbox } from "e2b";
import { isLocal, required } from "./config.ts";
import { incidentFile, sandboxFile } from "./project-incident-sources.ts";
import type { Check } from "./schema.ts";

const exec = promisify(execFile);
const testSource = `import test from "node:test";
import assert from "node:assert/strict";
import { calculateQuote } from "./quote.ts";

test("the affected two-unit quote returns 2400 paise", () => {
  assert.deepEqual(calculateQuote(2), { quantity: 2, totalPaise: 2400, currency: "INR" });
});

test("the patch preserves the one-unit quote and rejects invalid quantities", () => {
  assert.deepEqual(calculateQuote(1), { quantity: 1, totalPaise: 1200, currency: "INR" });
  assert.throws(() => calculateQuote(0), RangeError);
});
`;

function result(exitCode: number, stdout: string, stderr: string): Check {
  const report = stdout.trim();
  const output = report.length <= 4000 ? report : `${report.slice(0, 3000)}\n…\n${report.slice(-980)}`;
  return { exitCode, output: `${output}\n${stderr.trim().slice(0, 999)}`.trim() };
}

async function localCheck(source: string) {
  const folder = await mkdtemp(join(tmpdir(), "woz-quote-"));
  const container = `woz-check-${randomUUID()}`;
  try {
    // Docker Desktop maps the sandbox user differently on different hosts.
    // The container receives only these two synthetic files on a read-only mount.
    await Promise.all([
      writeFile(join(folder, "quote.ts"), source, { mode: 0o644 }),
      writeFile(join(folder, "quote.test.ts"), testSource, { mode: 0o644 }),
    ]);
    const cwd = "/check";
    const args = ["run", "--rm", "--pull=never", "--name", container, "--network", "none", "--read-only",
      "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "64", "--memory", "192m",
      "--cpus", "1", "--user", `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      "-v", `${folder}:${cwd}:ro`, "--workdir", cwd, "-e", "DEMO_QUOTE_REGRESSION=1",
      "node:24-alpine", "node", "--test", "--test-reporter=tap", "quote.test.ts"];
    try {
      const output = await exec("docker", args, { timeout: 20_000, maxBuffer: 16_000 });
      return result(0, output.stdout, output.stderr);
    } catch (error) {
      const failed = error as { code?: unknown; stdout?: string; stderr?: string };
      if (typeof failed.code !== "number" || failed.code >= 125) throw new Error("Local sandbox did not complete.");
      return result(failed.code, failed.stdout ?? "", failed.stderr ?? "");
    }
  } finally {
    await exec("docker", ["rm", "--force", container], { timeout: 5_000 }).catch(() => {});
    await rm(folder, { force: true, recursive: true });
  }
}

async function hostedCheck(
  files: Record<string, string>, testPaths: string[], envs?: Record<string, string>,
) {
  const entries = Object.entries(files);
  for (const [path] of entries) sandboxFile.parse(path);
  for (const path of testPaths) incidentFile.parse(path);
  const sandbox = await Sandbox.create(required("E2B_TEMPLATE"), {
    apiKey: required("E2B_API_KEY"),
    timeoutMs: 45_000,
    allowInternetAccess: false,
    network: { allowPublicTraffic: false },
  });
  try {
    const cwd = "/tmp/woz-check";
    await sandbox.files.makeDir(cwd);
    const paths = new Set<string>();
    for (const [file] of entries) {
      const segments = file.split("/").slice(0, -1);
      for (let i = 1; i <= segments.length; i++) paths.add(segments.slice(0, i).join("/"));
    }
    for (const directory of paths) await sandbox.files.makeDir(`${cwd}/${directory}`);
    await sandbox.files.write(entries.map(([path, data]) => ({ path: `${cwd}/${path}`, data })));
    const tests = testPaths.map((path) => `./${path}`).join(" ");
    try {
      const output = await sandbox.commands.run(`node --test --test-reporter=tap ${tests}`, {
        cwd, envs, timeoutMs: 12_000,
      });
      return result(output.exitCode, output.stdout, output.stderr);
    } catch (error) {
      if (!(error instanceof CommandExitError)) throw error;
      return result(error.exitCode, error.stdout, error.stderr);
    }
  } finally {
    await sandbox.kill().catch(() => console.warn("Sandbox cleanup will rely on its configured timeout"));
  }
}

export function testQuote(source: string) {
  return isLocal() ? localCheck(source)
    : hostedCheck({ "quote.ts": source, "quote.test.ts": testSource }, ["quote.test.ts"], { DEMO_QUOTE_REGRESSION: "1" });
}

export function testProjectSource(files: Record<string, string>, testPaths: string[]) {
  return hostedCheck(files, testPaths);
}
