import type { Metadata } from 'next';
import Link from 'next/link';
import { incidentSourcesConfigured } from '../../../../lib/project-incident-sources.ts';
import { requireProject } from '../../../../lib/projects.ts';
import styles from '../../projects.module.css';
import { disconnectIncidentSource } from './actions.ts';
import { SourceForm } from './source-form.tsx';

export const metadata: Metadata = { title: 'Incident sources' };

export default async function IncidentSources({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const project = await requireProject(id);

    const available = !project.archivedAt && incidentSourcesConfigured();

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>Incident sources</h1>
            {project.archivedAt && <p>Restore this project to change its connections.</p>}
            {!incidentSourcesConfigured() && <p>Incident sources are currently unavailable.</p>}

            <section id="github" className={styles.form}>
                <h2>GitHub and deployment history</h2>
                <p>{project.links.github === 'Connected'
                    ? `Connected to ${project.repository}`
                    : project.hasGitHub ? 'GitHub needs to be reconnected.' : 'Connect your repository.'}</p>
                {available && <>
                    <p>Use a fine-grained token limited to this repository with Contents and Deployments read access. GitHub App installation tokens work until expiry. Choose a source file to patch and the offline Node tests that exercise it. Add local imports and JSON fixtures as supporting files.</p>
                    <SourceForm projectId={id} provider="github" repository={project.repository} service={null} />
                    {project.hasGitHub && <form action={disconnectIncidentSource.bind(null, id, 'github')}>
                        <button className={styles.secondaryButton}>Disconnect GitHub</button>
                    </form>}
                </>}
            </section>
            <section id="grafana" className={styles.form}>
                <h2>Logs, metrics and traces</h2>
                <p>{project.links.grafana === 'Connected'
                    ? `Connected to Grafana Cloud for ${project.service} in ${project.environment}`
                    : project.hasGrafana ? 'Grafana needs to be reconnected.' : 'Connect your Grafana Cloud query endpoints.'}</p>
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
