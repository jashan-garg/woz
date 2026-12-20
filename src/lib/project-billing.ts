import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { database } from "./db.ts";
import {
  cancelRazorpaySubscription, checkRazorpayPlan, createRazorpaySubscription, fetchRazorpaySubscription,
  RazorpayError, type RazorpayConfig, type RazorpaySubscription,
} from "./razorpay.ts";
import { projectAgentSubscriptions, userProjects } from "./schema.ts";
import { matchesSignature } from "./signatures.ts";

type Db = ReturnType<typeof database>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Billing = typeof projectAgentSubscriptions.$inferSelect;

export function projectBilling(projectId: string, db: Db | Tx = database()) {
  return db.select().from(projectAgentSubscriptions).where(eq(projectAgentSubscriptions.projectId, projectId));
}

const ended = new Set(["cancelled", "completed", "expired"]);
const hasPaidAccess = (row: Billing) => Boolean(row.paidUntil && row.paidUntil.getTime() > Date.now());

export function hasOpenSubscription(row: Billing | undefined) {
  return Boolean(row && (hasPaidAccess(row) || (row.subscriptionId
    ? !ended.has(row.status)
    : row.checkoutExpiresAt.getTime() > Date.now())));
}

export class BillingError extends Error {}

async function lockProject(tx: Tx, projectId: string, owner?: string) {
  const [project] = await tx.select({ id: userProjects.id }).from(userProjects)
    .where(and(
      eq(userProjects.id, projectId),
      isNull(userProjects.archivedAt),
      owner === undefined ? undefined : eq(userProjects.ownerSubject, owner),
    )).for("update");
  if (!project) throw new BillingError("Project unavailable.");
}

async function saveSubscription(tx: Tx, row: Billing, remote: RazorpaySubscription) {
  if (remote.plan_id !== row.planId || (row.subscriptionId && remote.id !== row.subscriptionId)) {
    throw new BillingError("Razorpay returned a subscription that does not match this project.");
  }
  const paidUntil = remote.status === "cancelled" || remote.status === "expired"
    ? null
    : (remote.status === "active" || remote.status === "completed") && remote.paid_count > 0 && remote.current_end
      ? new Date(remote.current_end * 1000)
      : row.paidUntil;
  const [updated] = await tx.update(projectAgentSubscriptions).set({
    subscriptionId: remote.id, status: remote.status, paidUntil,
  }).where(and(eq(projectAgentSubscriptions.projectId, row.projectId),
    eq(projectAgentSubscriptions.checkoutId, row.checkoutId))).returning();
  if (!updated) throw new BillingError("The checkout reservation is no longer current.");
  if (hasPaidAccess(updated)) {
    await tx.update(userProjects).set({ agentBillingRequired: true }).where(eq(userProjects.id, row.projectId));
  }
  return updated;
}

export async function startProjectCheckout(config: RazorpayConfig, projectId: string, owner: string) {
  const db = database();
  const reservation = await db.transaction(async (tx) => {
    await lockProject(tx, projectId, owner);
    let [row] = await projectBilling(projectId, tx);
    if (row?.subscriptionId && !ended.has(row.status) && !hasPaidAccess(row)) {
      row = await saveSubscription(tx, row, await fetchRazorpaySubscription(config, row.subscriptionId));
    }
    if (hasOpenSubscription(row)) {
      if (row.status === "created" && row.subscriptionId && row.checkoutExpiresAt.getTime() > Date.now()) {
        return { row, create: false };
      }
      if (!row.subscriptionId) throw new BillingError("Checkout is being prepared. Try refreshing this project.");
      return { row, create: false };
    }

    const next = {
      projectId, planId: config.planId, checkoutId: randomUUID(), checkoutExpiresAt: new Date(Date.now() + 60 * 60_000),
      status: "creating", subscriptionId: null, paidUntil: null,
    };
    await tx.insert(projectAgentSubscriptions).values(next)
      .onConflictDoUpdate({ target: projectAgentSubscriptions.projectId, set: next });
    return { row: next, create: true };
  });
  if (!reservation.create) return reservation.row;

  const { row } = reservation;
  const abandon = () => db.delete(projectAgentSubscriptions)
    .where(and(eq(projectAgentSubscriptions.checkoutId, row.checkoutId), isNull(projectAgentSubscriptions.subscriptionId)));
  try {
    await checkRazorpayPlan(config);
  } catch (error) {
    await abandon();
    throw error;
  }

  let remote: RazorpaySubscription;
  try {
    remote = await createRazorpaySubscription(config, row.checkoutId, row.checkoutExpiresAt);
  } catch (error) {
    if (error instanceof RazorpayError && [400, 401, 403, 404, 422].includes(error.status)) await abandon();
    // An ambiguous provider response keeps the reservation until the unshared checkout expires.
    throw error;
  }
  return db.transaction(async (tx) => {
    await lockProject(tx, projectId, owner);
    return saveSubscription(tx, row, remote);
  });
}

export async function refreshProjectBilling(
  config: RazorpayConfig, projectId: string, owner: string,
  operation: { kind: "refresh" | "cancel" } | { kind: "verify"; paymentId: string; subscriptionId: string; signature: string },
) {
  return database().transaction(async (tx) => {
    await lockProject(tx, projectId, owner);
    const [row] = await projectBilling(projectId, tx);
    if (!row?.subscriptionId) {
      if (operation.kind === "verify") throw new BillingError("This project has no checkout to verify.");
      return row;
    }
    if (operation.kind === "verify" && (row.subscriptionId !== operation.subscriptionId ||
        !matchesSignature(operation.signature, config.secret, operation.paymentId + "|" + row.subscriptionId))) {
      throw new BillingError("Razorpay could not verify this payment for the project.");
    }
    const remote = await fetchRazorpaySubscription(config, row.subscriptionId);
    const current = operation.kind === "cancel" && !ended.has(remote.status)
      ? await cancelRazorpaySubscription(config, row.subscriptionId)
      : remote;
    return saveSubscription(tx, row, current);
  });
}

export async function syncRazorpayWebhook(config: RazorpayConfig, subscriptionId: string) {
  const db = database();
  const [target] = await db.select({ projectId: projectAgentSubscriptions.projectId }).from(projectAgentSubscriptions)
    .where(eq(projectAgentSubscriptions.subscriptionId, subscriptionId));
  if (!target) return;
  await db.transaction(async (tx) => {
    await lockProject(tx, target.projectId);
    const [row] = await projectBilling(target.projectId, tx);
    if (row?.subscriptionId !== subscriptionId) return;
    await saveSubscription(tx, row, await fetchRazorpaySubscription(config, subscriptionId));
  }).catch((error) => {
    // Archived projects can only have ended subscriptions. Late notices need no update.
    if (!(error instanceof BillingError) || error.message !== "Project unavailable.") throw error;
  });
}
