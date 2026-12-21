'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { requireProject } from '../lib/projects.ts';

const tools = [
    { key: 'github', name: 'GitHub', detail: 'Code & deployments', path: '/sources#github' },
    { key: 'grafana', name: 'Grafana', detail: 'Logs, metrics & traces', path: '/sources#grafana' },
    { key: 'slack', name: 'Slack', detail: 'Chat & incident alerts', path: '#slack' },
    { key: 'vscode', name: 'VS Code', detail: 'Review & development', path: '/vscode' },
] as const;

type Connections = Awaited<ReturnType<typeof requireProject>>['links'];

export function ConnectionMeter({ links, compact }: { links: Connections; compact?: boolean }) {
    const count = tools.filter(({ key }) => links[key] === 'Connected').length;
    return (
        <div className="meter" aria-live="polite">
            {compact ? <span className="providers">
                {tools.map(({ key, name }) => <img key={key} src={`/${key}.svg`} width="20" height="20"
                    alt={`${name} · ${links[key]}`} title={`${name} · ${links[key]}`} data-linked={links[key] === 'Connected'} />)}
            </span> : <span className="segments" aria-hidden="true">
                {tools.map(({ key }, index) => <i key={key} data-lit={index < count} />)}
            </span>}
            <span>{count} of {tools.length} connected</span>
        </div>
    );
}

export function ConnectionsPanel({ project }: { project?: { id: string; links: Connections; archived: boolean } }) {
    const [demo, setDemo] = useState<Connections>({
        github: 'Connected', grafana: 'Connected', slack: 'Connected', vscode: 'Not connected',
    });
    const links = project?.links ?? demo;
    return (
        <section className="connections" id="integrations" aria-labelledby="connections-title">
            <div className="connection-heading">
                <h2 id="connections-title">Project connections</h2>
                {!project && <span className="demo-tag">Interactive demo</span>}
                {project?.archived && <span className="demo-tag">Paused</span>}
                <ConnectionMeter links={links} />
            </div>
            <div className="ports">
                {tools.map(({ key, name, detail, path }) => {
                    const connected = links[key] === 'Connected';
                    const content = <>
                        <img width="34" height="34" src={`/${key}.svg`} alt="" />
                        <span><strong>{name}</strong><small>{detail}</small></span>
                        <span className="link-state" data-linked={connected}>
                            {links[key]}
                        </span>
                    </>;
                    return project
                        ? <Link key={key} href={`/projects/${project.id}${path}`}>{content}</Link>
                        : <button key={key} type="button" aria-pressed={connected}
                            title={`Toggle ${name} in the demo`}
                            onClick={() => setDemo({ ...demo, [key]: connected ? 'Not connected' : 'Connected' })}>{content}</button>;
                })}
            </div>
        </section>
    );
}
