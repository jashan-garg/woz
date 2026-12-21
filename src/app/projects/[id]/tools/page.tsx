import type { Metadata } from 'next';
import Link from 'next/link';
import { incidentSourcesConfigured } from '../../../../lib/project-incident-sources.ts';
import { requireProject } from '../../../../lib/projects.ts';
import styles from '../../projects.module.css';
import { ApiCheckForm, UpgradeReviewForm } from './tool-forms.tsx';

export const metadata: Metadata = { title: 'Project tools' };

export default async function ProjectTools({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const project = await requireProject(id);

    return (
        <div className={styles.settings}>
            <Link className={styles.back} href={`/projects/${id}`}>← {project.name}</Link>
            <h1>Project tools</h1>
            {project.archivedAt || (project.agentBillingRequired && !project.paid) ? <p>An active project agent is required.</p>
                : !incidentSourcesConfigured() ? <p>Project tools are currently unavailable.</p>
                : project.links.github !== 'Connected' ? <p><Link href={`/projects/${id}/sources`}>Connect GitHub</Link> to use these tools.</p>
                : <><ApiCheckForm projectId={id} /><UpgradeReviewForm projectId={id} /></>}
        </div>
    );
}
