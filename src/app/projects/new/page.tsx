import type { Metadata } from 'next';
import Link from 'next/link';
import { ProjectForm } from '../project-form.tsx';
import styles from '../projects.module.css';

export const metadata: Metadata = { title: 'New project' };

export default function NewProjectPage() {
    return (
        <div className={styles.settings}>
            <Link className={styles.back} href="/projects">← Projects</Link>
            <h1>New project</h1>
            <ProjectForm />
        </div>
    );
}
