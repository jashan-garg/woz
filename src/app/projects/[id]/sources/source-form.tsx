'use client';

import { useActionState } from 'react';
import styles from '../../projects.module.css';
import { saveIncidentSource, type SourceState } from './actions.ts';

export function SourceForm({ projectId, provider, repository, service }: {
    projectId: string;
    provider: 'github' | 'grafana';
    repository: string | null;
    service: string | null;
}) {
    const [state, save, pending] = useActionState<SourceState, FormData>(
        saveIncidentSource.bind(null, projectId, provider), {},
    );
    return (
        <form action={save} className={`${styles.form} ${styles.sourceForm}`} autoComplete="off">
            {provider === 'github' ? (
                <>
                    <label>Repository <input name="repository" required defaultValue={repository ?? ''} placeholder="owner/repo" /></label>
                    <label>Fine-grained GitHub token <input type="password" name="token" required autoComplete="new-password" /></label>
                    <div className={styles.formFields}>
                        <label>Source file <input name="sourcePath" required placeholder="src/rate.ts" /></label>
                        <label>Node test file <input name="testPath" required placeholder="src/rate.test.ts" /></label>
                    </div>
                </>
            ) : (
                <>
                    <label>OpenTelemetry service name <input name="service" required defaultValue={service ?? ''} /></label>
                    <label>Grafana Cloud read token <input type="password" name="token" required autoComplete="new-password" /></label>
                    {(['logs', 'metrics', 'traces'] as const).map((signal) => (
                        <div key={signal} className={styles.formFields}>
                            <label>{signal[0].toUpperCase() + signal.slice(1)} query URL
                                <input name={signal + 'Url'} type="url" required />
                            </label>
                            <label>{signal[0].toUpperCase() + signal.slice(1)} tenant ID
                                <input name={signal + 'User'} required inputMode="numeric" />
                            </label>
                        </div>
                    ))}
                    <div className={styles.formFields}>
                        <label>Error field in logs <input name="errorField" required defaultValue="error_code" /></label>
                        <label>Error counter metric <input name="errorMetric" required placeholder="app_requests_total" /></label>
                    </div>
                </>
            )}
            {state.error && <p className={styles.error} role="alert">{state.error}</p>}
            <button className={styles.primary} disabled={pending}>{pending ? 'Verifying…' : 'Verify and connect'}</button>
        </form>
    );
}
