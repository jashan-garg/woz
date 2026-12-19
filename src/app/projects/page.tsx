import type { Metadata } from 'next';
import Link from 'next/link';
import { listProjects, requireProjectUser } from '../../lib/projects.ts';
import styles from './projects.module.css';

export const metadata: Metadata = { title: 'Projects' };

export default async function ProjectsPage({
    searchParams,
}: {
    searchParams: Promise<{ view?: string | string[] }>;
}) {
    const user = await requireProjectUser();
    const { view } = await searchParams;
    const archiveView = view === 'archived';
    const projects = await listProjects(user.id);
    const archivedCount = projects.filter((project) => project.archivedAt).length;
    const visible = projects.filter((project) => Boolean(project.archivedAt) === archiveView);

    return (
        <>
            <div className={styles.heading}>
                <div>
                    <h1>Your projects</h1>
                    <p>Manage your project details and repositories.</p>
                </div>
                <Link className={styles.primary} href="/projects/new">New project <span aria-hidden="true">+</span></Link>
            </div>
            <nav className={styles.tabs} aria-label="Project views">
                <Link href="/projects" aria-current={!archiveView ? 'page' : undefined}>
                    Active <span>{projects.length - archivedCount}</span>
                </Link>
                <Link href="/projects?view=archived" aria-current={archiveView ? 'page' : undefined}>
                    Archived <span>{archivedCount}</span>
                </Link>
            </nav>
            {visible.length ? (
                <ul className={styles.projectList}>
                    {visible.map((project) => (
                        <li key={project.id}>
                            <Link className={styles.projectRow} href={`/projects/${project.id}`}>
                                <div className={styles.projectIdentity}>
                                    <span className={styles.projectMark} aria-hidden="true">{project.name[0]?.toUpperCase()}</span>
                                    <div>
                                        <strong>{project.name}</strong>
                                        {project.repository && <span className={styles.repo}>{project.repository}</span>}
                                    </div>
                                </div>
                                <span className={styles.environment}>{project.environment}</span>
                                <span className={styles.chevron} aria-hidden="true">›</span>
                            </Link>
                        </li>
                    ))}
                </ul>
            ) : (
                <section className={styles.empty}>
                    <h2>{archiveView ? 'No archived projects' : 'No active projects'}</h2>
                    {archiveView ? <p>Projects you archive will appear here.</p> :
                        <Link href="/projects/new">Add a project</Link>}
                </section>
            )}
        </>
    );
}
