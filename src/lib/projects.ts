import { and, desc, eq } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { auth, googleAuthConfigured } from '../auth.ts';
import { database } from './db.ts';
import { userProjects } from './schema.ts';

export async function projectUser() {
    await connection();
    const session = googleAuthConfigured() ? await auth() : null;
    return session?.user?.id ? session.user : null;
}

export async function requireProjectUser() {
    const user = await projectUser();
    if (!user) redirect('/');
    return user;
}

export function ownedProject(id: string, ownerSubject: string) {
    return and(eq(userProjects.id, id), eq(userProjects.ownerSubject, ownerSubject));
}

export function listProjects(ownerSubject: string) {
    return database().select().from(userProjects)
        .where(eq(userProjects.ownerSubject, ownerSubject))
        .orderBy(desc(userProjects.updatedAt), userProjects.id);
}
