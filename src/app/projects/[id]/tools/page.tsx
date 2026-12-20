import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { agentAvailable } from '../../../../lib/agent-access.ts';
import { database } from '../../../../lib/db.ts';
import { incidentSourcesConfigured } from '../../../../lib/project-incident-sources.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { projectIncidentSources, userProjects } from '../../../../lib/schema.ts';
import styles from '../../projects.module.css';
import { ApiCheckForm, UpgradeReviewForm } from './tool-forms.tsx';

export const metadata: Metadata = { title: 'Project tools' };

export default async function ProjectTools({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();

    const [project] = await database().select({
        name: userProjects.name, archivedAt: userProjects.archivedAt, enabled: agentAvailable()!,
        connected: sql<boolean>`coalesce(
            ${projectIncidentSources.github} is not null and ${projectIncidentSources.repository} = ${userProjects.repository}, false
        )`,
    }).from(userProjects).leftJoin(projectIncidentSources, eq(projectIncidentSources.projectId, userProjects.id))
        .where(ownedProject(id, user.id));
    if (!project) notFound();

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>Project tools</h1>
            {project.archivedAt || !project.enabled ? <p>An active project agent is required.</p>
                : !incidentSourcesConfigured() ? <p>Project tools are currently unavailable.</p>
                : !project.connected ? <p><Link href={`/projects/${id}/sources`}>Connect GitHub</Link> to use these tools.</p>
                : <><ApiCheckForm projectId={id} /><UpgradeReviewForm projectId={id} /></>}
        </div>
    );
}
