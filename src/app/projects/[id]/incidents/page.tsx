import type { Metadata } from 'next';
import Link from 'next/link';
import { desc, eq } from 'drizzle-orm';
import { database } from '../../../../lib/db.ts';
import { ownedProject, requireProject } from '../../../../lib/projects.ts';
import { projectSlackAlerts, projectSlackLinks, userProjects } from '../../../../lib/schema.ts';
import { IncidentReport } from '../../../incident-report.tsx';
import styles from '../../projects.module.css';

export const metadata: Metadata = { title: 'Project incidents' };

export default async function ProjectIncidents({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const project = await requireProject(id);
    const incidents = await database().select({ alert: projectSlackAlerts }).from(projectSlackAlerts)
        .innerJoin(projectSlackLinks, eq(projectSlackLinks.id, projectSlackAlerts.linkId))
        .innerJoin(userProjects, eq(userProjects.id, projectSlackLinks.projectId))
        .where(ownedProject(id, project.ownerSubject)).orderBy(desc(projectSlackAlerts.startedAt)).limit(30);

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>Project incidents</h1>
            {incidents.length === 0 && <p>No alerts recorded for this project.</p>}
            {incidents.map(({ alert }) => (
                <article className={styles.form} key={alert.id} id={alert.id}>
                    <h2>{alert.title}</h2>
                    <p><time dateTime={alert.startedAt.toISOString()}>{alert.startedAt.toISOString()}</time>
                        {' · '}{alert.resolvedAt ? 'Resolved' : 'Open'}</p>
                    <p>{alert.investigationStatus === 'proposed' ? 'Recovery proposal ready'
                        : alert.investigationStatus === 'inconclusive' ? 'Investigation inconclusive'
                        : alert.investigationStatus === 'queued' ? 'Investigation queued' : 'Alert recorded'}</p>
                    {alert.result && <p>{alert.result.diagnosis}</p>}
                    <IncidentReport evidence={alert.evidence} result={alert.result} />
                </article>
            ))}
        </div>
    );
}
