import type { Evidence, Result } from '../lib/schema.ts';

export function IncidentReport({ evidence, result, expanded = false }: {
    evidence: Evidence | null;
    result: Result | null;
    expanded?: boolean;
}) {
    return <>
        {evidence && <section className="panel">
            <h3>Evidence</h3>
            <dl className="evidence">
                <div><dt>Release</dt><dd><a href={evidence.revisionUrl}>{evidence.sha.slice(0, 12)}</a></dd></div>
                <div><dt>Failing trace</dt><dd><code>{evidence.traceId}</code> · {evidence.span}</dd></div>
                <div><dt>Logged error</dt><dd><code>{evidence.error}</code></dd></div>
                <div><dt>Observed failed requests</dt><dd>{evidence.errorRequests ?? 'Unavailable'}</dd></div>
                {evidence.deploymentUrl && <div><dt>Deployment</dt><dd><a href={evidence.deploymentUrl}>GitHub deployments</a></dd></div>}
            </dl>
        </section>}
        {result && <section className="panel">
            <h3>Recovery</h3>
            <p>{result.recovery}</p>
            {result.mode === 'fixture' && <p className="secondary">Local demo proposal generated from the known fixture.</p>}
            {(['before', 'after'] as const).map((stage) => {
                const check = result[stage];
                return check && <details className="check" key={stage}>
                    <summary>{stage === 'before' ? 'Before' : 'After'} patch <span>Exit {check.exitCode}</span></summary>
                    <pre>{check.output}</pre>
                </details>;
            })}
            {result.patch && <details className="check" open={expanded}><summary>Proposed diff</summary><pre>{result.patch}</pre></details>}
        </section>}
    </>;
}
