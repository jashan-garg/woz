import type { Metadata } from 'next';
import Link from 'next/link';
import { listProjects, requireProjectUser } from '../../lib/projects.ts';
import { ConnectionMeter } from '../connections.tsx';
import styles from './projects.module.css';

export const metadata: Metadata = { title: 'Projects' };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ view?: string | string[] }> }) {
    const user = await requireProjectUser();
    const archived = (await searchParams).view === 'archived';
    const projects = await listProjects(user.id);
    const archivedCount = projects.filter((project) => project.archivedAt).length;
    const visible = projects.filter((project) => Boolean(project.archivedAt) === archived);

    return (
        <>
            <div className={styles.heading}>
                <h1>Your projects</h1>
                <Link className={styles.primary} href="/projects/new">+ New project</Link>
            </div>
            <nav className={styles.tabs} aria-label="Project views">
                <Link href="/projects" aria-current={!archived ? 'page' : undefined}>Active · {projects.length - archivedCount}</Link>
                <Link href="/projects?view=archived" aria-current={archived ? 'page' : undefined}>Archived · {archivedCount}</Link>
            </nav>
            {visible.map(({ id, name, links, environment, repository }) => (
                <Link key={id} className={styles.projectRow} href={`/projects/${id}`}>
                    <span className={styles.projectMark}>{name[0]?.toUpperCase()}</span>
                    <div><strong>{name}</strong><p>{environment}{repository && ` · ${repository}`}</p></div>
                    <ConnectionMeter links={links} compact />
                    <span aria-hidden="true">→</span>
                </Link>
            ))}
            {!visible.length && <div className={styles.empty}>
                <img src="/woz.svg" alt="" width="60" height="42" />
                <h2>{archived ? 'No archived projects' : 'Create your first project'}</h2>
                <p>{archived ? 'Projects you archive will appear here.' : 'Connect your code, telemetry and Slack channel to a project agent.'}</p>
            </div>}
        </>
    );
}
