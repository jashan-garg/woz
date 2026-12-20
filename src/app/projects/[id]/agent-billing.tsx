'use client';

import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { changeProjectBilling } from '../billing-actions.ts';
import styles from '../projects.module.css';

type CheckoutPayment = {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
};
type CheckoutOptions = {
    key: string;
    order_id: string;
    amount: number;
    currency: 'INR';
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

export function AgentBilling({ projectId, configured, archived, preview, hasOrder, paid }: {
    projectId: string;
    configured: boolean;
    archived: boolean;
    preview: boolean;
    hasOrder: boolean;
    paid: boolean;
}) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [message, setMessage] = useState('');

    async function manage(kind: 'start' | 'refresh') {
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
                    order_id: result.checkout.orderId,
                    amount: result.checkout.amount,
                    currency: 'INR',
                    name: 'Woz',
                    description: 'One-time activation for one project agent',
                    handler: (payment) => { void verify(payment); },
                    modal: { ondismiss: () => { setPending(false); router.refresh(); } },
                });
                checkout.on('payment.failed', () => setMessage('Test payment failed. You can retry in Razorpay Checkout.'));
                checkout.open();
                checkoutOpen = true;
            } else if (result.active) {
                setMessage('Test payment verified. Your project agent is active.');
            } else if (kind === 'refresh') {
                setMessage('Razorpay has yet to confirm the test payment.');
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
                orderId: payment.razorpay_order_id, signature: payment.razorpay_signature,
            });
            setMessage(result.error ?? (result.active
                ? 'Test payment verified. Your project agent is active.'
                : 'Checkout verified. Refresh billing status after Razorpay confirms the payment.'));
            router.refresh();
        } catch {
            setMessage('Could not confirm the payment yet. Refresh billing status to check the result.');
        } finally {
            setPending(false);
        }
    }

    const label = paid ? 'Test payment complete'
        : hasOrder ? 'Awaiting test payment' : preview ? 'Preview access' : 'Agent inactive';

    return (
        <section className={`${styles.settingsRow} ${styles.billing}`} aria-labelledby="agent-billing">
            <div>
                <h2 id="agent-billing">Billing</h2>
                <p><strong>₹1,000 one-time</strong> · One agent per project</p>
                <p>Razorpay Test Mode · No real charges</p>
                <p>{label}</p>
                {!paid && !configured && <p>Test checkout is unavailable until Razorpay is configured.</p>}
                {message && <p role="status">{message}</p>}
            </div>
            {configured && !archived && !paid && (
                <div className={styles.billingActions}>
                    <Script src="https://checkout.razorpay.com/v1/checkout.js"
                        onReady={() => setLoaded(true)} onError={() => setMessage('Razorpay Checkout could not load. Reload this page to try again.')} />
                    <button type="button" className={styles.primary} disabled={pending || !loaded}
                        onClick={() => void manage('start')}>
                        {hasOrder ? 'Resume test checkout' : 'Pay ₹1,000 in Test Mode'}
                    </button>
                    {hasOrder && <button type="button" className={styles.secondaryButton} disabled={pending}
                        onClick={() => void manage('refresh')}>Refresh billing status</button>}
                </div>
            )}
        </section>
    );
}
