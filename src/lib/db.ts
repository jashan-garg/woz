import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { required } from "./config.ts";

const globals = globalThis as typeof globalThis & {
  wozPool?: Pool;
  wozBoss?: Promise<PgBoss>;
};

export const queue = "investigate-incident";
export const projectSlackQueue = "project-slack";
export const projectInvestigationQueue = "project-investigation";

export function database() {
  globals.wozPool ??= new Pool({ connectionString: required("DATABASE_URL"), max: 5 });
  return drizzle(globals.wozPool);
}

export function queueClient() {
  globals.wozBoss ??= (async () => {
    const boss = new PgBoss({ connectionString: required("DATABASE_URL"), max: 3 });
    boss.on("error", (error) => console.error("Incident queue", error.message));
    await boss.start();
    await boss.createQueue(queue, { retryLimit: 3, retryDelay: 5, retryBackoff: true, expireInSeconds: 180 });
    await boss.createQueue(projectSlackQueue, { retryLimit: 4, retryDelay: 10, retryBackoff: true, expireInSeconds: 120 });
    await boss.createQueue(projectInvestigationQueue, { retryLimit: 4, retryDelay: 6, retryBackoff: true, expireInSeconds: 240 });
    return boss;
  })().catch((error) => {
    globals.wozBoss = undefined;
    throw error;
  });
  return globals.wozBoss;
}

export async function closeDatabase() {
  const boss = await globals.wozBoss;
  await boss?.stop();
  await globals.wozPool?.end();
}
