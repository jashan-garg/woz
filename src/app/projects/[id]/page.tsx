import type { Metadata } from 'next';
import Link from 'next/link';
import { agentModel } from '../../../lib/config.ts';
import { requireProject } from '../../../lib/projects.ts';
import { razorpayConfig } from '../../../lib/razorpay.ts';
import { Assembly } from '../../assembly.tsx';
import { ConnectionsPanel } from '../../connections.tsx';
import { setProjectArchived } from '../actions.ts';
import { SlackSettings } from './slack-settings.tsx';
import { AgentBilling } from './agent-billing.tsx';
import { ProjectForm } from '../project-form.tsx';
import styles from '../projects.module.css';

export const metadata: Metadata = { title: 'Project settings' };

export default async function ProjectPage({ params, searchParams }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ slack?: string | string[] }>;
}) {
    const { id } = await params;
    const project = await requireProject(id);
    const { name, environment, description, repository, paid, hasOrder, links } = project;
    const { slack } = await searchParams;
    const archived = Boolean(project.archivedAt);
    const preview = !project.agentBillingRequired;
    const status = archived ? 'Archived' : paid ? 'Active' : preview ? 'Preview access' : 'Payment required';
    return (
        <>
            <Link className={styles.back} href={archived ? '/projects?view=archived' : '/projects'}>← Projects</Link>
            <div className={styles.heading}>
                <div className={styles.projectTitle}>
                    <Assembly />
                    <div><h1>{name}</h1><p>{environment} · {agentModel} · {status}</p></div>
                </div>
                <nav className={styles.actions}>
                    <Link className={styles.secondaryButton} href={`/projects/${id}/tools`}>Project tools</Link>
                    <Link className={styles.primary} href={`/projects/${id}/incidents`}>View incidents →</Link>
                </nav>
            </div>
            <ConnectionsPanel project={{ id, links, archived }} />
            <div className={styles.columns}>
                <section>
                    <h2>Project details</h2>
                    <ProjectForm project={{ id, name, description, environment, repository }} />
                </section>
                <section>
                    <h2>Agent settings</h2>
                    <SlackSettings projectId={id} link={project.slack} archived={archived} status={typeof slack === 'string' ? slack : undefined} />
                    <AgentBilling projectId={id} configured={Boolean(razorpayConfig())} archived={archived}
                        preview={preview} hasOrder={hasOrder} paid={paid} />
                    <form className={styles.settingsRow} action={setProjectArchived.bind(null, id, !archived)}>
                        <p>{archived ? 'Resume monitoring this project.' : 'Pause monitoring and move to archives.'}</p>
                        <button className={styles.secondaryButton}>{archived ? 'Restore project' : 'Archive project'}</button>
                    </form>
                </section>
            </div>
        </>
    );
}
