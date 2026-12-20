import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../../../lib/db.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { projectSlackAlerts, projectSlackLinks, userProjects } from '../../../../lib/schema.ts';
import styles from '../../projects.module.css';

export const metadata: Metadata = { title: 'Project incidents' };

export default async function ProjectIncidents({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();

    const [project] = await database().select({ name: userProjects.name }).from(userProjects).where(ownedProject(id, user.id));
    if (!project) notFound();
    const incidents = await database().select({ alert: projectSlackAlerts }).from(projectSlackAlerts)
        .innerJoin(projectSlackLinks, eq(projectSlackLinks.id, projectSlackAlerts.linkId))
        .innerJoin(userProjects, eq(userProjects.id, projectSlackLinks.projectId))
        .where(ownedProject(id, user.id)).orderBy(desc(projectSlackAlerts.startedAt)).limit(30);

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
                    {alert.evidence && (
                        <ul>
                            <li>Release <a href={alert.evidence.revisionUrl}>{alert.evidence.sha.slice(0, 12)}</a></li>
                            {alert.evidence.deploymentUrl && <li><a href={alert.evidence.deploymentUrl}>Deployment history</a></li>}
                            <li>Trace <code>{alert.evidence.traceId}</code> · {alert.evidence.span}</li>
                            <li>Error <code>{alert.evidence.error}</code></li>
                            {alert.evidence.errorRequests !== null && <li>Error counter {alert.evidence.errorRequests}</li>}
                        </ul>
                    )}
                    {alert.result && <>
                        <p>{alert.result.diagnosis}</p>
                        <p>{alert.result.recovery}</p>
                        {alert.result.before && <details>
                            <summary>Before patch · exit {alert.result.before.exitCode}</summary>
                            <pre className={styles.incidentOutput}>{alert.result.before.output}</pre>
                        </details>}
                        {alert.result.after && <details>
                            <summary>After patch · exit {alert.result.after.exitCode}</summary>
                            <pre className={styles.incidentOutput}>{alert.result.after.output}</pre>
                        </details>}
                        {alert.result.patch && <details>
                            <summary>Proposed diff</summary>
                            <pre className={styles.incidentOutput}>{alert.result.patch}</pre>
                        </details>}
                    </>}
                </article>
            ))}
        </div>
    );
}
