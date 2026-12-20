'use server';

import { z } from 'zod';
import { BillingError, refreshProjectBilling, startProjectCheckout } from '../../lib/project-billing.ts';
import { projectUser } from '../../lib/projects.ts';
import { razorpayConfig, subscriptionId } from '../../lib/razorpay.ts';

const operations = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('start') }),
    z.object({ kind: z.literal('refresh') }),
    z.object({ kind: z.literal('cancel') }),
    z.object({
        kind: z.literal('verify'),
        paymentId: z.string().regex(/^pay_[A-Za-z0-9]+$/),
        subscriptionId,
        signature: z.string().regex(/^[a-f0-9]{64}$/i),
    }),
]);

export async function changeProjectBilling(projectId: string, value: unknown) {
    const user = await projectUser();
    if (!user) return { error: 'Sign in to manage project billing.' };
    const operation = operations.safeParse(value);
    if (!z.uuid().safeParse(projectId).success || !operation.success) return { error: 'Invalid billing request.' };
    const config = razorpayConfig();
    if (!config) return { error: 'Razorpay Test Mode is not configured.' };

    try {
        const action = operation.data;
        const state = action.kind === 'start'
            ? await startProjectCheckout(config, projectId, user.id)
            : await refreshProjectBilling(config, projectId, user.id, action);
        const checkout = action.kind === 'start' && state?.status === 'created' && state.subscriptionId &&
            state.checkoutExpiresAt.getTime() > Date.now()
            ? { key: config.keyId, subscriptionId: state.subscriptionId }
            : undefined;
        return { status: state?.status ?? null, active: Boolean(state?.paidUntil && state.paidUntil.getTime() > Date.now()), checkout };
    } catch (error) {
        if (error instanceof BillingError) return { error: error.message };
        return { error: 'Razorpay or Woz billing is temporarily unavailable. Refresh the billing status before trying again.' };
    }
}
