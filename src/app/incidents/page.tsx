import type { Metadata } from "next";
import { and, desc, eq } from "drizzle-orm";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { z } from "zod";
import { isLocal, project } from "../../lib/config.ts";
import { canReadDashboard } from "../../lib/dashboard-access.ts";
import { database } from "../../lib/db.ts";
import { IncidentReport } from "../incident-report.tsx";
import { incidents, notifications } from "../../lib/schema.ts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Incidents" };

const statusName = {
  queued: "Queued",
  investigating: "Investigating",
  proposed: "Proposal ready",
  inconclusive: "Inconclusive",
} as const;

function time(date: Date) {
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
  }).format(date);
}

export default async function Incidents({ searchParams }: { searchParams: Promise<{ incident?: string | string[] }> }) {
  if (!canReadDashboard((await headers()).get("authorization"))) notFound();
  const { incident } = await searchParams;
  const selected = z.uuid().optional().safeParse(incident);
  if (!selected.success) notFound();
  const db = database();
  const recent = await db.select({
    id: incidents.id, title: incidents.title, startedAt: incidents.startedAt, status: incidents.status,
  }).from(incidents).where(eq(incidents.project, project.id)).orderBy(desc(incidents.recordedAt)).limit(30);
  const id = selected.data ?? recent[0]?.id;
  const [active] = id ? await db.select().from(incidents)
    .where(and(eq(incidents.project, project.id), eq(incidents.id, id))).limit(1) : [];
  if (selected.data && !active) notFound();
  const messages = active && isLocal()
    ? await db.select().from(notifications).where(eq(notifications.incidentId, active.id)).orderBy(notifications.id)
    : [];

  return (
    <>
      <header className="topbar">
        <a className="brand" href="/incidents" aria-label="Woz incidents">Woz</a>
        <span className="topbar-context">{project.name} <span aria-hidden="true">/</span> {project.environment}</span>
      </header>
      <main className="workspace">
        <div className="workspace-heading">
          <h1>Incidents</h1>
          <a className="button" href={active ? `/incidents?incident=${active.id}` : "/incidents"}>Refresh</a>
        </div>
        <div className="workspace-grid">
          <nav className="incident-list" aria-label="Recent incidents">
            {recent.length === 0 && <p className="empty-list">No incidents recorded.</p>}
            {recent.map((item) => (
              <a href={`/incidents?incident=${item.id}`} key={item.id} aria-current={item.id === active?.id ? "page" : undefined}>
                <span className="list-title">{item.title}</span>
                <span className="list-detail">{statusName[item.status]} <span>·</span> {time(item.startedAt)}</span>
              </a>
            ))}
          </nav>
          {!active ? <section className="panel empty-state"><h2>Waiting for an alert</h2><p>Staging failures and their investigations will appear here.</p></section> : (
            <article className="incident-detail">
              <section className="panel incident-summary">
                <div className="incident-meta"><span className={`status status-${active.status}`}>{statusName[active.status]}</span><time dateTime={active.startedAt.toISOString()}>{time(active.startedAt)} IST</time></div>
                <h2>{active.title}</h2>
                {active.result ? <p>{active.result.diagnosis}</p> : <p>Waiting for the investigation to complete.</p>}
                {active.resolvedAt && <p>Alert resolved at {time(active.resolvedAt)} IST.</p>}
              </section>
              <IncidentReport evidence={active.evidence} result={active.result} expanded />
              {messages.length > 0 && <section className="panel">
                <h3>Notifications</h3>
                <ul className="message-list">{messages.map((message) => (
                  <li key={message.id}><span>{message.kind === "alert" ? "Incident alert" : "Investigation report"}</span><time>{time(message.sentAt)} IST</time></li>
                ))}</ul>
                {active.thread?.startsWith("local:") && <p className="secondary">Captured by the local Slack preview.</p>}
              </section>}
            </article>
          )}
        </div>
      </main>
    </>
  );
}
