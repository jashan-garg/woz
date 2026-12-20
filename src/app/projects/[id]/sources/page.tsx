import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { database } from '../../../../lib/db.ts';
import { incidentSourcesConfigured } from '../../../../lib/project-incident-sources.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { projectIncidentSources, userProjects } from '../../../../lib/schema.ts';
import styles from '../../projects.module.css';
import { disconnectIncidentSource } from './actions.ts';
import { SourceForm } from './source-form.tsx';

export const metadata: Metadata = { title: 'Incident sources' };

export default async function IncidentSources({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();

    const [project] = await database().select({
        name: userProjects.name, environment: userProjects.environment, repository: userProjects.repository,
        archivedAt: userProjects.archivedAt, service: projectIncidentSources.service,
        sourceEnvironment: projectIncidentSources.environment, sourceRepository: projectIncidentSources.repository,
        hasGitHub: sql<boolean>`${projectIncidentSources.github} is not null`,
        hasGrafana: sql<boolean>`${projectIncidentSources.grafana} is not null`,
    }).from(userProjects).leftJoin(projectIncidentSources, eq(projectIncidentSources.projectId, userProjects.id))
        .where(ownedProject(id, user.id));
    if (!project) notFound();

    const available = !project.archivedAt && incidentSourcesConfigured();

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>Incident sources</h1>
            {project.archivedAt && <p>Restore this project to change its connections.</p>}
            {!incidentSourcesConfigured() && <p>Incident sources are currently unavailable.</p>}

            <section className={styles.form}>
                <h2>GitHub and deployment history</h2>
                <p>{project.hasGitHub && project.sourceRepository === project.repository
                    ? `Connected to ${project.sourceRepository}`
                    : project.hasGitHub ? 'Reconnect GitHub for the current repository.' : 'Connect your repository.'}</p>
                {available && <>
                    <p>Use a fine-grained token limited to this repository with Contents and Deployments read access. GitHub App installation tokens work until expiry. Choose a source file to patch and the offline Node tests that exercise it. Add local imports and JSON fixtures as supporting files.</p>
                    <SourceForm projectId={id} provider="github" repository={project.repository} service={null} />
                    {project.hasGitHub && <form action={disconnectIncidentSource.bind(null, id, 'github')}>
                        <button className={styles.secondaryButton}>Disconnect GitHub</button>
                    </form>}
                </>}
            </section>
            <section className={styles.form}>
                <h2>Logs, metrics and traces</h2>
                <p>{project.hasGrafana && project.sourceEnvironment === project.environment
                    ? `Connected to Grafana Cloud for ${project.service} in ${project.environment}`
                    : project.hasGrafana ? 'Reconnect Grafana for the current environment.' : 'Connect your Grafana Cloud query endpoints.'}</p>
                {available && <>
                    <p>Use a Grafana Cloud access policy with read access to all three signals. Woz correlates error logs with trace IDs and release SHAs from the selected service.</p>
                    <SourceForm projectId={id} provider="grafana" repository={null} service={project.service} />
                    {project.hasGrafana && <form action={disconnectIncidentSource.bind(null, id, 'grafana')}>
                        <button className={styles.secondaryButton}>Disconnect Grafana</button>
                    </form>}
                </>}
            </section>
            {project.service && (
                <p className={styles.form}>
                    Send Grafana alerts to the webhook in this project’s Slack settings. Set
                    <code>service_name={project.service}</code> and <code>environment={project.environment}</code> on the rule.
                </p>
            )}
        </div>
    );
}
