import { and, eq, isNull } from "drizzle-orm";
import { database } from "./db.ts";
import {
  agentPricePaise, fetchRazorpayOrderPayments, fetchRazorpayPayment, projectRazorpayOrder,
  type RazorpayConfig, type RazorpayPayment,
} from "./razorpay.ts";
import { projectAgentPayments, userProjects } from "./schema.ts";
import { matchesSignature } from "./signatures.ts";

type Db = ReturnType<typeof database>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Billing = typeof projectAgentPayments.$inferSelect;

export function projectBilling(projectId: string, db: Db | Tx = database()) {
  return db.select().from(projectAgentPayments).where(eq(projectAgentPayments.projectId, projectId));
}

export class BillingError extends Error {}

async function lockOwnedProject(tx: Tx, projectId: string, owner: string) {
  const [project] = await tx.select({ id: userProjects.id }).from(userProjects)
    .where(and(eq(userProjects.id, projectId), eq(userProjects.ownerSubject, owner), isNull(userProjects.archivedAt)))
    .for("update");
  if (!project) throw new BillingError("Project unavailable.");
}

function isCapturedForOrder(payment: RazorpayPayment, orderId: string) {
  return payment.order_id === orderId && payment.amount === agentPricePaise &&
    payment.currency === "INR" && payment.status === "captured" && payment.amount_refunded === 0;
}

async function recordPayment(tx: Tx, row: Billing, payment: RazorpayPayment | undefined) {
  if (!payment || row.paidAt || !isCapturedForOrder(payment, row.orderId)) return row;
  const [updated] = await tx.update(projectAgentPayments)
    .set({ paidAt: new Date(), paymentId: payment.id })
    .where(eq(projectAgentPayments.projectId, row.projectId)).returning();
  await tx.update(userProjects).set({ agentBillingRequired: true }).where(eq(userProjects.id, row.projectId));
  return updated;
}

async function refreshOrder(tx: Tx, config: RazorpayConfig, row: Billing) {
  if (row.paidAt) return row;
  const payments = await fetchRazorpayOrderPayments(config, row.orderId);
  return recordPayment(tx, row, payments.find((payment) => isCapturedForOrder(payment, row.orderId)));
}

export async function startProjectCheckout(config: RazorpayConfig, projectId: string, owner: string) {
  return database().transaction(async (tx) => {
    await lockOwnedProject(tx, projectId, owner);
    const [row] = await projectBilling(projectId, tx);
    if (row) return refreshOrder(tx, config, row);

    const order = await projectRazorpayOrder(config, "woz_" + projectId);
    const [created] = await tx.insert(projectAgentPayments).values({ projectId, orderId: order.id }).returning();
    return created;
  });
}

export async function refreshProjectBilling(
  config: RazorpayConfig, projectId: string, owner: string,
  operation: { kind: "refresh" } | { kind: "verify"; paymentId: string; orderId: string; signature: string },
) {
  return database().transaction(async (tx) => {
    await lockOwnedProject(tx, projectId, owner);
    const [row] = await projectBilling(projectId, tx);
    if (operation.kind === "refresh") return row && refreshOrder(tx, config, row);
    if (!row) throw new BillingError("This project has no checkout to verify.");
    if (row.orderId !== operation.orderId ||
        !matchesSignature(operation.signature, config.secret, row.orderId + "|" + operation.paymentId)) {
      throw new BillingError("Razorpay could not verify this payment for the project.");
    }
    if (row.paidAt) return row;
    const payment = await fetchRazorpayPayment(config, operation.paymentId);
    if (payment.id !== operation.paymentId || payment.order_id !== row.orderId) {
      throw new BillingError("Razorpay could not verify this payment for the project.");
    }
    return recordPayment(tx, row, payment);
  });
}

export async function syncRazorpayWebhook(config: RazorpayConfig, orderId: string, paymentId: string) {
  return database().transaction(async (tx) => {
    const [target] = await tx.select({ id: userProjects.id }).from(userProjects)
      .innerJoin(projectAgentPayments, eq(projectAgentPayments.projectId, userProjects.id))
      .where(eq(projectAgentPayments.orderId, orderId)).for("update", { of: userProjects });
    if (!target) return;
    const [row] = await projectBilling(target.id, tx);
    if (!row || row.paidAt) return;
    const payment = await fetchRazorpayPayment(config, paymentId);
    if (payment.id !== paymentId || !isCapturedForOrder(payment, orderId)) {
      throw new BillingError("Razorpay capture is not confirmed.");
    }
    await recordPayment(tx, row, payment);
  });
}
