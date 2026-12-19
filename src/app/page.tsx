import { redirect } from 'next/navigation';
import { z } from 'zod';
import { googleAuthConfigured, signIn } from '../auth.ts';
import { projectUser } from '../lib/projects.ts';
import styles from './projects/projects.module.css';

export default async function Home({
    searchParams,
}: {
    searchParams: Promise<{ incident?: string | string[]; error?: string | string[] }>;
}) {
    const { incident, error } = await searchParams;
    const existingIncident = z.uuid().safeParse(incident);
    if (existingIncident.success) redirect(`/incidents?incident=${existingIncident.data}`);
    if (await projectUser()) redirect('/projects');

    const configured = googleAuthConfigured();
    return (
        <main className={styles.login}>
            <div className={styles.loginCard}>
                <span className="brand">
                    <span className="brand-mark" aria-hidden="true">w</span> Woz
                </span>
                <h1>Sign in to Woz</h1>
                <p>Access your project dashboard.</p>
                {configured ? (
                    <form action={async () => {
                        'use server';
                        if (!googleAuthConfigured()) redirect('/');
                        await signIn('google', { redirectTo: '/projects' });
                    }}>
                        <button className={styles.google}>Continue with Google</button>
                    </form>
                ) : <p className={styles.error} role="status">Google sign-in is unavailable.</p>}
                {error && <p className={styles.error} role="alert">Google sign-in failed. Try again.</p>}
            </div>
        </main>
    );
}
