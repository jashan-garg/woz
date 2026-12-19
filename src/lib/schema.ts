import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
  createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
  archivedAt: timestamp({ withTimezone: true }),
}, (table) => [
  index("user_projects_owner_updated").on(table.ownerSubject, table.updatedAt),
]);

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
