import type { Metadata } from 'next';
import Link from 'next/link';
import { requireProject } from '../../../../lib/projects.ts';
import { vscodeConnectionsForProject } from '../../../../lib/vscode-connections.ts';
import styles from '../../projects.module.css';
import { ConnectionCode } from './connection-code.tsx';
import { revokeVscode } from './actions.ts';

export const metadata: Metadata = { title: 'VS Code connections' };

export default async function VscodeConnections({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const project = await requireProject(id);
    const connections = await vscodeConnectionsForProject(id, project.ownerSubject);

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>VS Code connections</h1>
            <section className={styles.settingsRow}>
                <div>
                    <h2>Woz Projects</h2>
                    <p>In VS Code, open Extensions, select the ••• menu and choose Install from VSIX.</p>
                    <p>Open your project folder, then choose Connect project in the Woz sidebar.</p>
                </div>
                <a className={styles.secondaryButton} href="/api/vscode/extension" download>Download extension ↓</a>
            </section>
            {project.archivedAt ? <p>Restore {project.name} to connect another workspace.</p> : <ConnectionCode projectId={id} />}
            {connections.map((item) => (
                <section className={styles.settingsRow} key={item.id}>
                    <div>
                        <h2>{item.workspaceName}</h2>
                        <p>{project.archivedAt ? 'Paused while archived' : 'Connected to this project'}</p>
                    </div>
                    <form action={revokeVscode.bind(null, id, item.id)}>
                        <button className={styles.secondaryButton}>Revoke access</button>
                    </form>
                </section>
            ))}
        </div>
    );
}
