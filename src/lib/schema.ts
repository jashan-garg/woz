import { boolean, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

export type Evidence = {
  traceId: string;
  span: string;
  error: string;
  sha: string;
  errorRequests: number | null;
  revisionUrl: string;
  deploymentUrl: string | null;
};

export type Check = { exitCode: number; output: string };
export type Result = {
  diagnosis: string;
  recovery: string;
  patch: string | null;
  before: Check | null;
  after: Check | null;
  mode: "fixture" | "openai";
};

export const userProjects = pgTable("user_projects", {
  id: uuid().primaryKey().defaultRandom(),
  ownerSubject: text().notNull(),
  name: text().notNull(),
  description: text().default("").notNull(),
  environment: text().notNull(),
  repository: text(),
  agentBillingRequired: boolean().default(false).notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  archivedAt: timestamp({ withTimezone: true }),
}, (table) => [
  index("user_projects_owner_updated").on(table.ownerSubject, table.updatedAt),
]);

export const projectAgentSubscriptions = pgTable("project_agent_subscriptions", {
  projectId: uuid().primaryKey().references(() => userProjects.id, { onDelete: "cascade" }),
  checkoutId: uuid().notNull(),
  checkoutExpiresAt: timestamp({ withTimezone: true }).notNull(),
  subscriptionId: text().unique(),
  planId: text().notNull(),
  status: text().notNull(),
  paidUntil: timestamp({ withTimezone: true }),
});

export const projectAgentPayments = pgTable("project_agent_payments", {
  projectId: uuid().primaryKey().references(() => userProjects.id, { onDelete: "cascade" }),
  orderId: text().notNull().unique(),
  paymentId: text().unique(),
  paidAt: timestamp({ withTimezone: true }),
});

export const projectIncidentSources = pgTable("project_incident_sources", {
  projectId: uuid().primaryKey().references(() => userProjects.id, { onDelete: "cascade" }),
  revision: uuid().notNull().defaultRandom(),
  repository: text(),
  environment: text(),
  service: text(),
  github: text(),
  grafana: text(),
  apiCheckedAt: timestamp({ withTimezone: true }),
  upgradesCheckedAt: timestamp({ withTimezone: true }),
});

export const incidents = pgTable("incidents", {
  id: uuid().primaryKey().defaultRandom(),
  project: text().notNull(),
  fingerprint: text().notNull(),
  title: text().notNull(),
  startedAt: timestamp({ withTimezone: true }).notNull(),
  recordedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  resolvedAt: timestamp({ withTimezone: true }),
  status: text({ enum: ["queued", "investigating", "proposed", "inconclusive"] }).notNull().default("queued"),
  thread: text(),
  evidence: jsonb().$type<Evidence>(),
  result: jsonb().$type<Result>(),
  reportDeliveredAt: timestamp({ withTimezone: true }),
}, (table) => [
  uniqueIndex("incidents_fingerprint").on(table.project, table.fingerprint),
  index("incidents_recent").on(table.project, table.recordedAt),
]);

export const deployments = pgTable("deployments", {
  id: text().primaryKey(),
  project: text().notNull(),
  sha: text().notNull(),
  url: text().notNull(),
  deployedAt: timestamp({ withTimezone: true }).notNull(),
});

export const notifications = pgTable("notifications", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  incidentId: uuid().notNull().references(() => incidents.id),
  kind: text({ enum: ["alert", "report"] }).notNull(),
  body: text().notNull(),
  sentAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (table) => [uniqueIndex("notifications_once").on(table.incidentId, table.kind)]);

export const projectSlackLinks = pgTable("project_slack_links", {
  id: uuid().primaryKey(),
  projectId: uuid().notNull().unique().references(() => userProjects.id, { onDelete: "cascade" }),
  teamId: text().notNull(),
  appId: text().notNull(),
  botUserId: text().notNull(),
  channelId: text().notNull(),
  channelName: text().notNull(),
  sealedToken: text().notNull(),
  linkedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  uniqueIndex("project_slack_team_channel").on(table.teamId, table.channelId),
]);

export const projectSlackMessages = pgTable("project_slack_messages", {
  eventId: text().primaryKey(),
  linkId: uuid().notNull().references(() => projectSlackLinks.id, { onDelete: "cascade" }),
  eventTs: text().notNull(),
  threadTs: text().notNull(),
  prompt: text().notNull(),
  reply: text(),
  sentAt: timestamp({ withTimezone: true }),
}, (table) => [
  index("project_slack_thread").on(table.linkId, table.threadTs, table.eventTs),
]);

export const projectSlackAlerts = pgTable("project_slack_alerts", {
  id: uuid().primaryKey().defaultRandom(),
  linkId: uuid().notNull().references(() => projectSlackLinks.id, { onDelete: "cascade" }),
  fingerprint: text().notNull(),
  title: text().notNull(),
  startedAt: timestamp({ withTimezone: true }).notNull(),
  resolvedAt: timestamp({ withTimezone: true }),
  slackTs: text(),
  resolutionSentAt: timestamp({ withTimezone: true }),
  sourcesRevision: uuid(),
  investigationStatus: text({ enum: ["queued", "proposed", "inconclusive"] }),
  evidence: jsonb().$type<Evidence>(),
  result: jsonb().$type<Result>(),
  reportDeliveredAt: timestamp({ withTimezone: true }),
}, (table) => [
  uniqueIndex("project_slack_alert_fingerprint").on(table.linkId, table.fingerprint),
  index("project_slack_alert_recent").on(table.linkId, table.startedAt),
]);

export const vscodeConnections = pgTable("vscode_connections", {
  id: uuid().primaryKey().defaultRandom(),
  projectId: uuid().notNull().references(() => userProjects.id, { onDelete: "cascade" }),
  codeHash: text().notNull().unique(),
  codeExpiresAt: timestamp({ withTimezone: true }).notNull(),
  tokenHash: text().unique(),
  workspaceName: text(),
  connectedAt: timestamp({ withTimezone: true }),
  revokedAt: timestamp({ withTimezone: true }),
}, (table) => [
  index("vscode_connections_project").on(table.projectId, table.connectedAt),
]);

export const vscodeTurns = pgTable("vscode_turns", {
  connectionId: uuid().notNull().references(() => vscodeConnections.id, { onDelete: "cascade" }),
  threadId: uuid().notNull(),
  id: uuid().notNull(),
  question: text().notNull(),
  answer: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.connectionId, table.threadId, table.id] }),
  index("vscode_turns_thread_time").on(table.connectionId, table.threadId, table.createdAt),
]);

export const requestLimits = pgTable("request_limits", {
  key: text().primaryKey(),
  windowStart: timestamp({ withTimezone: true }).notNull(),
  used: integer().notNull(),
});
