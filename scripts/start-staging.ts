import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const children = new Set<ChildProcess>();
let stopping = false;

async function run(name: string, args: string[]) {
  const child = spawn(process.execPath, args, { stdio: "inherit" });
  children.add(child);
  try {
    const [code, signal] = await once(child, "exit");
    if (code !== 0 && !stopping) throw new Error(`${name} exited with ${signal ?? code}`);
  } finally {
    children.delete(child);
  }
}

function stop() {
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
  await run("Database migration", ["scripts/migrate.ts"]);
  if (!stopping) {
    const next = fileURLToPath(import.meta.resolve("next/dist/bin/next"));
    await Promise.race([
      run("Dashboard", [next, "start"]),
      run("Incident worker", ["src/worker.ts"]),
    ]);
    if (!stopping) throw new Error("A staging process stopped unexpectedly.");
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  stop();
}
