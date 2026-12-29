'use server';

import { takeQuota } from '../../lib/rate-limit.ts';
import { z } from 'zod';
import { BillingError, refreshProjectBilling, startProjectCheckout } from '../../lib/project-billing.ts';
import { projectUser } from '../../lib/projects.ts';
import { agentPricePaise, orderId, paymentId, razorpayConfig } from '../../lib/razorpay.ts';

const operations = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('start') }),
    z.object({ kind: z.literal('refresh') }),
    z.object({
        kind: z.literal('verify'),
        paymentId,
        orderId,
        signature: z.string().regex(/^[a-f0-9]{64}$/i),
    }),
]);

export async function changeProjectBilling(projectId: string, value: unknown) {
    const user = await projectUser();
    if (!user) return { error: 'Sign in to manage project billing.' };
    const operation = operations.safeParse(value);
    if (!z.uuid().safeParse(projectId).success || !operation.success) return { error: 'Invalid billing request.' };
    if (!await takeQuota(user.id, 'billing', 12)) return { error: 'Too many checkout requests. Please wait a minute.' };
    const config = razorpayConfig();
    if (!config) return { error: 'Razorpay Test Mode is not configured.' };

    try {
        const action = operation.data;
        const state = action.kind === 'start'
            ? await startProjectCheckout(config, projectId, user.id)
            : await refreshProjectBilling(config, projectId, user.id, action);
        const checkout = action.kind === 'start' && state && !state.paidAt
            ? { key: config.keyId, orderId: state.orderId, amount: agentPricePaise }
            : undefined;
        return { active: Boolean(state?.paidAt), checkout };
    } catch (error) {
        if (error instanceof BillingError) return { error: error.message };
        return { error: 'Razorpay or Woz billing is temporarily unavailable. Refresh the billing status before trying again.' };
    }
}
