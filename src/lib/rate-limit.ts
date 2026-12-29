import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { database } from "./db.ts";
import { requestLimits } from "./schema.ts";

export class RateLimited extends Error {}

// Use the database clock and a single atomic update across dashboard and worker replicas.
export async function takeQuota(actor: string, action: string, maximum: number, seconds = 60) {
  const key = createHash("sha256").update(JSON.stringify([actor, action])).digest("hex");
  const reset = sql`${requestLimits.windowStart} + make_interval(secs => ${seconds}) <= now()`;
  const [row] = await database().insert(requestLimits).values({ key, used: 1, windowStart: sql`now()` })
    .onConflictDoUpdate({
      target: requestLimits.key,
      set: {
        used: sql`case when ${reset} then 1 else ${requestLimits.used} + 1 end`,
        windowStart: sql`case when ${reset} then now() else ${requestLimits.windowStart} end`,
      },
      setWhere: sql`${reset} or ${requestLimits.used} < ${maximum}`,
    }).returning({ used: requestLimits.used });
  return Boolean(row);
}

export async function chatAllowed(projectId: string) {
  return await takeQuota(projectId, "chat", 8) && await takeQuota(projectId, "chat-hour", 40, 3600);
}
