'use client';

import { useActionState } from 'react';
import Link from 'next/link';
import { saveProject, type ProjectFormState } from './actions.ts';
import styles from './projects.module.css';

type Details = { id: string; name: string; description: string; environment: string; repository: string | null };

export function ProjectForm({ project }: { project?: Details }) {
    const [state, submit, pending] = useActionState<ProjectFormState, FormData>(
        saveProject.bind(null, project?.id ?? null),
        {},
    );

    const values = state.values ?? project;

    return (
        <form className={styles.form} action={submit}>
            <div className={styles.formFields}>
                <label>Project name
                    <input name="name" defaultValue={values?.name ?? ''} required maxLength={80} />
                </label>
                <label>Environment
                    <input name="environment" defaultValue={values?.environment ?? 'production'} required maxLength={40} />
                </label>
            </div>
            <label>GitHub repository <span>Optional</span>
                <input name="repository" defaultValue={values?.repository ?? ''} placeholder="owner/repo" maxLength={140} autoCapitalize="none" spellCheck={false} />
            </label>
            <label>Description <span>Optional</span>
                <textarea name="description" defaultValue={values?.description ?? ''} rows={4} maxLength={500} />
            </label>
            <p className={styles.error} role="status">{state.error}</p>
            <div className={styles.actions}>
                <button className={styles.primary} disabled={pending}>
                    {pending ? 'Saving…' : project ? 'Save changes' : 'Create project'}
                </button>
                <Link className={styles.secondaryButton} href="/projects">Cancel</Link>
            </div>
        </form>
    );
}
