import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { fromDrizzle } from "pg-boss";
import { z } from "zod";
import { project } from "./config.ts";
import { database, queue, queueClient } from "./db.ts";
import { matchesSignature, validTimestamp } from "./signatures.ts";
import { incidents } from "./schema.ts";

export async function readGrafanaAlert<T>(request: Request, secret: string, schema: z.ZodType<T>) {
  const timestamp = request.headers.get("x-grafana-alerting-timestamp");
  const signature = request.headers.get("x-grafana-alerting-signature");
  if (!validTimestamp(timestamp)) return new Response(null, { status: 401 });
  const raw = await request.text();
  if (raw.length > 200_000) return new Response(null, { status: 413 });
  if (!matchesSignature(signature, secret, `${timestamp}:${raw}`)) return new Response(null, { status: 401 });
  const body = schema.safeParse(await new Response(raw).json().catch(() => null));
  return body.success ? body.data : new Response(null, { status: 400 });
}

export const grafanaEvent = z.object({
  status: z.enum(["firing", "resolved"]),
  fingerprint: z.string().min(1).max(100),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }).optional(),
});

const alert = grafanaEvent.extend({
  labels: z.object({ project: z.string(), service_name: z.string(), environment: z.string() }),
});

export const alertEnvelope = z.object({ alerts: z.array(alert).min(1).max(50) });
type Alert = z.infer<typeof alert>;

export function isProjectAlert({ labels }: Alert) {
  return labels.project === project.id && labels.service_name === project.service && labels.environment === project.environment;
}

export function incidentKey<T extends Pick<Alert, "fingerprint" | "startsAt">>({ fingerprint, startsAt }: T) {
  return createHash("sha256").update(`${fingerprint}:${Date.parse(startsAt)}`).digest("hex");
}

export async function recordAlerts(alerts: Alert[]) {
  const jobs = await queueClient();
  return database().transaction(async (tx) => {
    const created: string[] = [];
    for (const alert of alerts) {
      const fingerprint = incidentKey(alert);
      if (alert.status === "resolved") {
        await tx.update(incidents).set({ resolvedAt: alert.endsAt ? new Date(alert.endsAt) : new Date() })
          .where(and(eq(incidents.project, project.id), eq(incidents.fingerprint, fingerprint)));
        continue;
      }

      const [incident] = await tx.insert(incidents).values({
        project: project.id,
        fingerprint,
        title: "Staging quote endpoint returned an error",
        startedAt: new Date(alert.startsAt),
      }).onConflictDoNothing().returning({ id: incidents.id });

      if (incident) {
        const job = await jobs.send(queue, { incidentId: incident.id }, { db: fromDrizzle(tx, sql) });
        if (!job) throw new Error("Incident was not queued");
        created.push(incident.id);
      }
    }
    return created;
  });
}
