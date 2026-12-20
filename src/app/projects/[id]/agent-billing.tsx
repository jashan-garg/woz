'use client';

import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { changeProjectBilling } from '../billing-actions.ts';
import styles from '../projects.module.css';

type CheckoutPayment = {
    razorpay_payment_id: string;
    razorpay_subscription_id: string;
    razorpay_signature: string;
};
type CheckoutOptions = {
    key: string;
    subscription_id: string;
    name: string;
    description: string;
    handler: (payment: CheckoutPayment) => void;
    modal: { ondismiss: () => void };
};
type Checkout = { open: () => void; on: (event: 'payment.failed', handler: () => void) => void };

declare global {
    interface Window {
        Razorpay?: new (options: CheckoutOptions) => Checkout;
    }
}

const statusLabels: Record<string, string> = {
    creating: 'Preparing checkout',
    created: 'Awaiting test payment',
    authenticated: 'Awaiting first charge',
    active: 'Awaiting payment confirmation',
    pending: 'Payment retry pending',
    halted: 'Payments halted',
    paused: 'Subscription paused',
    cancelled: 'Subscription cancelled',
    completed: 'Subscription completed',
    expired: 'Checkout expired',
};

export function AgentBilling({ projectId, configured, archived, preview, status, hasSubscription, paidUntil, canStart }: {
    projectId: string;
    configured: boolean;
    archived: boolean;
    preview: boolean;
    status: string | null;
    hasSubscription: boolean;
    paidUntil: string | null;
    canStart: boolean;
}) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [message, setMessage] = useState('');

    async function manage(kind: 'start' | 'refresh' | 'cancel') {
        setPending(true);
        setMessage('');
        let checkoutOpen = false;
        try {
            const result = await changeProjectBilling(projectId, { kind });
            router.refresh();
            if (result.error) {
                setMessage(result.error);
                return;
            }
            if (result.checkout && window.Razorpay) {
                const checkout = new window.Razorpay({
                    key: result.checkout.key,
                    subscription_id: result.checkout.subscriptionId,
                    name: 'Woz',
                    description: 'One project agent · ₹1,000 per month',
                    handler: (payment) => { void verify(payment); },
                    modal: { ondismiss: () => { setPending(false); router.refresh(); } },
                });
                checkout.on('payment.failed', () => setMessage('Test payment failed. You can retry in Razorpay Checkout.'));
                checkout.open();
                checkoutOpen = true;
            }
        } catch {
            setMessage('Could not complete the billing request. Refresh the billing status before trying again.');
        } finally {
            if (!checkoutOpen) setPending(false);
        }
    }

    async function verify(payment: CheckoutPayment) {
        setPending(true);
        try {
            const result = await changeProjectBilling(projectId, {
                kind: 'verify', paymentId: payment.razorpay_payment_id,
                subscriptionId: payment.razorpay_subscription_id, signature: payment.razorpay_signature,
            });
            setMessage(result.error ?? (result.active
                ? 'Test payment verified. Your project agent is active.'
                : 'Test checkout verified. Refresh billing status after Razorpay confirms the first charge.'));
            router.refresh();
        } catch {
            setMessage('Could not confirm the payment yet. Refresh billing status to check the result.');
        } finally {
            setPending(false);
        }
    }

    const canCancel = hasSubscription && !['cancelled', 'expired', 'completed'].includes(status ?? '');
    const label = paidUntil ? 'Test subscription active'
        : status ? statusLabels[status] : preview ? 'Preview access' : 'Agent inactive';

    return (
        <section className={`${styles.settingsRow} ${styles.billing}`} aria-labelledby="agent-billing">
            <div>
                <h2 id="agent-billing">Billing</h2>
                <p><strong>₹1,000 per month</strong> · One agent per project</p>
                <p>Razorpay Test Mode · No real charges</p>
                {canStart && configured && !archived && <p>Up to 12 monthly test payments. Cancel anytime.</p>}
                <p>{label}{paidUntil ? ` · Paid through ${paidUntil}` : ''}</p>
                {!configured && <p>Test checkout is unavailable until Razorpay is configured.</p>}
                {message && <p role="status">{message}</p>}
            </div>
            {configured && !archived && (
                <div className={styles.billingActions}>
                    {canStart && <>
                        <Script src="https://checkout.razorpay.com/v1/checkout.js"
                            onReady={() => setLoaded(true)} onError={() => setMessage('Razorpay Checkout could not load. Reload this page to try again.')} />
                        <button type="button" className={styles.primary} disabled={pending || !loaded}
                            onClick={() => void manage('start')}>
                            {status === 'created' ? 'Resume test checkout' : 'Subscribe in Test Mode'}
                        </button>
                    </>}
                    {hasSubscription && <button type="button" className={styles.secondaryButton} disabled={pending}
                        onClick={() => void manage('refresh')}>Refresh billing status</button>}
                    {canCancel && <button type="button" className={styles.secondaryButton} disabled={pending}
                        onClick={() => void manage('cancel')}>
                        {status === 'created' ? 'Cancel test checkout' : 'Cancel test subscription'}
                    </button>}
                </div>
            )}
        </section>
    );
}
