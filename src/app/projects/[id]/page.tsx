import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { agentModel } from '../../../lib/config.ts';
import { database } from '../../../lib/db.ts';
import { ownedProject, requireProjectUser } from '../../../lib/projects.ts';
import { userProjects } from '../../../lib/schema.ts';
import { setProjectArchived } from '../actions.ts';
import { ProjectForm } from '../project-form.tsx';
import styles from '../projects.module.css';

export const metadata: Metadata = { title: 'Project settings' };

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();

    const [project] = await database().select().from(userProjects).where(ownedProject(id, user.id));
    if (!project) notFound();

    const archived = Boolean(project.archivedAt);
    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={archived ? '/projects?view=archived' : '/projects'}>← Projects</Link>
            <h1>{project.name}</h1>
            <ProjectForm project={{
                id: project.id,
                name: project.name,
                description: project.description,
                environment: project.environment,
                repository: project.repository,
            }} />
            <section className={styles.settingsRow} aria-label="Agent">
                <div><h2>Agent</h2><p>Setup pending</p></div>
                <code>{agentModel}</code>
            </section>
            <section className={styles.settingsRow} aria-label="Project visibility">
                <div>
                    <h2>{archived ? 'Archived project' : 'Archive project'}</h2>
                    <p>{archived ? 'Restore this project to your active list.' : 'Move this project to your archive.'}</p>
                </div>
                <form action={setProjectArchived.bind(null, project.id, !archived)}>
                    <button className={styles.secondaryButton}>{archived ? 'Restore project' : 'Archive project'}</button>
                </form>
            </section>
        </div>
    );
}
