'use client';

import { useActionState, useState, type ChangeEvent } from 'react';
import Link from 'next/link';
import { saveProject, type ProjectFormState } from './actions.ts';
import styles from './projects.module.css';

type Details = {
    id: string;
    name: string;
    description: string;
    environment: string;
    repository: string | null;
};

export function ProjectForm({ project }: { project?: Details }) {
    const [draft, setDraft] = useState({
        name: project?.name ?? '',
        environment: project?.environment ?? 'production',
        repository: project?.repository ?? '',
        description: project?.description ?? '',
    });
    const [state, submit, pending] = useActionState<ProjectFormState, FormData>(
        saveProject.bind(null, project?.id ?? null),
        {},
    );

    function field(name: keyof typeof draft) {
        return {
            id: name,
            name,
            value: draft[name],
            onChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
                const value = event.currentTarget.value;
                setDraft((current) => ({ ...current, [name]: value }));
            },
        };
    }

    return (
        <form className={styles.form} action={submit}>
            <div className={styles.formFields}>
                <label htmlFor="name">Project name
                    <input {...field('name')} required maxLength={80} />
                </label>
                <label htmlFor="environment">Environment
                    <input {...field('environment')} required maxLength={40} />
                </label>
            </div>
            <label htmlFor="repository">GitHub repository <span>Optional</span>
                <input {...field('repository')} placeholder="owner/repo" maxLength={140} autoCapitalize="none" spellCheck={false} />
            </label>
            <label htmlFor="description">Description <span>Optional</span>
                <textarea {...field('description')} rows={4} maxLength={500} />
            </label>
            <p className={styles.error} role="status">{state.error}</p>
            <div className={styles.formActions}>
                <button className={styles.primary} disabled={pending}>
                    {pending ? 'Saving…' : project ? 'Save changes' : 'Create project'}
                </button>
                <Link className={styles.secondaryButton} href="/projects">Cancel</Link>
            </div>
        </form>
    );
}
