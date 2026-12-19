import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { database } from '../../../../lib/db.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { userProjects } from '../../../../lib/schema.ts';
import { vscodeConnectionsForProject } from '../../../../lib/vscode-connections.ts';
import styles from '../../projects.module.css';
import { ConnectionCode } from './connection-code.tsx';
import { revokeVscode } from './actions.ts';

export const metadata: Metadata = { title: 'VS Code connections' };

export default async function VscodeConnections({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();
    const [project] = await database().select({
        name: userProjects.name, archivedAt: userProjects.archivedAt,
    }).from(userProjects).where(ownedProject(id, user.id));
    if (!project) notFound();
    const connections = await vscodeConnectionsForProject(id, user.id);

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>VS Code connections</h1>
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
