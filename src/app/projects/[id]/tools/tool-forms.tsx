'use client';

import { useActionState, useState } from 'react';
import styles from '../../projects.module.css';
import { runApiCheck, runUpgradeReview, type ApiState, type UpgradeState } from './actions.ts';

export function ApiCheckForm({ projectId }: { projectId: string }) {
    const [state, check, pending] = useActionState<ApiState, FormData>(runApiCheck.bind(null, projectId), {});
    const [path, setPath] = useState('/health');
    const [status, setStatus] = useState('200');
    const [contains, setContains] = useState('');
    return (
        <form action={check} className={styles.form}>
            <h2>API check</h2>
            <p>Send a GET request to the project’s public HTTPS deployment.</p>
            <div className={styles.formFields}>
                <label>Endpoint path
                    <input name="path" required maxLength={500} value={path} onChange={(event) => setPath(event.target.value)} />
                </label>
                <label>Expected HTTP status
                    <input name="status" type="number" required min={200} max={599}
                        value={status} onChange={(event) => setStatus(event.target.value)} />
                </label>
            </div>
            <label>Expected response text <span>Optional</span>
                <input name="contains" maxLength={160} value={contains} onChange={(event) => setContains(event.target.value)} />
            </label>
            {state.error && <p className={styles.error} role="alert">{state.error}</p>}
            {state.result && <div role="status">
                <p><strong>{state.result.passed ? 'Passed' : 'Failed'}</strong> · HTTP {state.result.status} · {state.result.elapsedMs} ms</p>
                {state.result.contains !== null && <p>{state.result.contains ? 'Expected text found.' : 'Expected text was missing.'}</p>}
                <p>Deployment revision <code>{state.revision?.slice(0, 12)}</code></p>
            </div>}
            <button type="submit" className={styles.primary} disabled={pending}>{pending ? 'Checking…' : 'Run API check'}</button>
        </form>
    );
}

export function UpgradeReviewForm({ projectId }: { projectId: string }) {
    const [state, review, pending] = useActionState<UpgradeState, FormData>(runUpgradeReview.bind(null, projectId), {});
    const [packages, setPackages] = useState('');
    return (
        <form action={review} className={styles.form}>
            <h2>Dependency upgrades</h2>
            <p>Check the deployed package.json against the public npm registry and get upgrade suggestions from GPT-6 Luna.</p>
            <label>Public npm packages <span>Up to 8, separated by spaces or commas</span>
                <textarea name="packages" required rows={2} maxLength={1720} placeholder="fastify @opentelemetry/api"
                    value={packages} onChange={(event) => setPackages(event.target.value)} />
            </label>
            {state.error && <p className={styles.error} role="alert">{state.error}</p>}
            {state.report && <div role="status">
                <p>Deployment revision <code>{state.revision?.slice(0, 12)}</code></p>
                {state.report.candidates.length > 0 && <ul>
                    {state.report.candidates.map(({ name, declared, latest, node }) => (
                        <li key={name}><code>{name}</code> declares <code>{declared}</code>. npm latest is <code>{latest}</code>
                            {node ? <> and declares Node <code>{node}</code></> : null}.</li>
                    ))}
                </ul>}
                {state.report.current.length > 0 && <p>No range update suggested for {state.report.current.join(', ')}.</p>}
                {state.report.unavailable.length > 0 && <p>Could not compare {state.report.unavailable.join(', ')} with a public release.</p>}
                {state.report.suggestion && <p>{state.report.suggestion}</p>}
                {state.report.candidates.length > 0 && !state.report.suggestion && <p>Luna’s review is temporarily unavailable.</p>}
            </div>}
            <button type="submit" className={styles.primary} disabled={pending}>{pending ? 'Reviewing…' : 'Review upgrades'}</button>
        </form>
    );
}
