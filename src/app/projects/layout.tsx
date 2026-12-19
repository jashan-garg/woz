import type { ReactNode } from 'react';
import Link from 'next/link';
import { signOut } from '../../auth.ts';
import { requireProjectUser } from '../../lib/projects.ts';
import styles from './projects.module.css';

export default async function ProjectsLayout({ children }: { children: ReactNode }) {
    const user = await requireProjectUser();
    return (
        <>
            <header className={styles.header}>
                <div className={styles.headerInner}>
                    <Link className="brand" href="/projects">
                        <span className="brand-mark" aria-hidden="true">w</span> Woz
                    </Link>
                    <div className={styles.account}>
                        <span title={user.email ?? undefined}>{user.email ?? user.name}</span>
                        <form action={async () => {
                            'use server';
                            await signOut({ redirectTo: '/' });
                        }}>
                            <button className={styles.secondaryButton}>Sign out</button>
                        </form>
                    </div>
                </div>
            </header>
            <main className={styles.main}>{children}</main>
        </>
    );
}
