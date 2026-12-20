import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { agentModel } from '../../../lib/config.ts';
import { database } from '../../../lib/db.ts';
import { hasOpenSubscription, projectBilling } from '../../../lib/project-billing.ts';
import { ownedProject, requireProjectUser } from '../../../lib/projects.ts';
import { razorpayConfig } from '../../../lib/razorpay.ts';
import { userProjects } from '../../../lib/schema.ts';
import { setProjectArchived } from '../actions.ts';
import { SlackSettings } from './slack-settings.tsx';
import { AgentBilling } from './agent-billing.tsx';
import { ProjectForm } from '../project-form.tsx';
import styles from '../projects.module.css';

export const metadata: Metadata = { title: 'Project settings' };

export default async function ProjectPage({ params, searchParams }: {
    params: Promise<{ id: string }>;
    searchParams: Promise<{ slack?: string | string[]; billing?: string | string[] }>;
}) {
    const user = await requireProjectUser();
    const { id } = await params;
    if (!z.uuid().safeParse(id).success) notFound();

    const [project] = await database().select().from(userProjects).where(ownedProject(id, user.id));
    if (!project) notFound();

    const archived = Boolean(project.archivedAt);
    const [{ slack, billing: billingNotice }, [billing]] = await Promise.all([searchParams, projectBilling(project.id)]);
    const paidUntil = billing?.paidUntil && billing.paidUntil.getTime() > Date.now()
        ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(billing.paidUntil)
        : null;
    const preview = !project.agentBillingRequired;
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
                <div><h2>Agent</h2><p>{archived ? 'Archived' : paidUntil ? 'Active' : preview ? 'Preview access' : 'Subscribe to activate'}</p></div>
                <code>{agentModel}</code>
            </section>
            <AgentBilling projectId={project.id} configured={Boolean(razorpayConfig())} archived={archived} preview={preview}
                status={billing?.status ?? null} hasSubscription={Boolean(billing?.subscriptionId)} paidUntil={paidUntil}
                canStart={!hasOpenSubscription(billing) || (billing?.status === 'created' && billing.checkoutExpiresAt.getTime() > Date.now())} />
            <SlackSettings projectId={project.id} archived={archived} status={typeof slack === "string" ? slack : undefined} />
            <section className={styles.settingsRow} aria-label="VS Code">
                <div><h2>VS Code</h2><p>Link a workspace for chat and code review.</p></div>
                <Link className={styles.secondaryButton} href={`/projects/${project.id}/vscode`}>Manage connections</Link>
            </section>
            <section className={styles.settingsRow} aria-label="Project visibility">
                <div>
                    <h2>{archived ? 'Archived project' : 'Archive project'}</h2>
                    <p>{archived ? 'Restore this project to your active list.' : 'Move this project to your archive.'}</p>
                    {billingNotice === 'cancel-first' && <p role="status">Cancel the test subscription before archiving this project.</p>}
                </div>
                <form action={setProjectArchived.bind(null, project.id, !archived)}>
                    <button className={styles.secondaryButton}>{archived ? 'Restore project' : 'Archive project'}</button>
                </form>
            </section>
        </div>
    );
}
