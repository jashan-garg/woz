'use server';

import { takeQuota } from '../../lib/rate-limit.ts';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { database } from '../../lib/db.ts';
import { ownedProject, requireProjectUser } from '../../lib/projects.ts';
import { userProjects } from '../../lib/schema.ts';

const fields = z.object({
    name: z.string().trim().min(1, 'Enter a project name.').max(80, 'Use at most 80 characters for the name.'),
    description: z.string().trim().max(500, 'Use at most 500 characters for the description.'),
    environment: z.string().trim().min(1, 'Enter an environment.').max(40, 'Use at most 40 characters for the environment.'),
    repository: z.string().trim().max(140)
        .refine((value) => value === '' || /^[a-z0-9][a-z0-9-]*\/(?!\.{1,2}$)[\w.-]+$/i.test(value),
            'Enter the GitHub repository as owner/repo.')
        .transform((value) => value || null),
});

export type ProjectFormState = { error?: string; values?: z.input<typeof fields> };

export async function saveProject(
    id: string | null,
    _state: ProjectFormState,
    form: FormData,
): Promise<ProjectFormState> {
    const user = await requireProjectUser();
    const { name, description, environment, repository } = Object.fromEntries(form);
    if (typeof name !== 'string' || typeof description !== 'string' ||
        typeof environment !== 'string' || typeof repository !== 'string') return { error: 'Invalid project details.' };
    const values = { name, description, environment, repository };
    const parsed = fields.safeParse(values);
    if (!parsed.success) return { values, error: parsed.error.issues[0]?.message ?? 'Check the project details.' };

    const db = database();
    if (id === null) {
        if (!await takeQuota(user.id, 'create-project', 5, 3600)) return { values, error: 'You can create five projects per hour. Try again later.' };
        await db.insert(userProjects).values({ ...parsed.data, ownerSubject: user.id, agentBillingRequired: true });
    } else {
        if (!z.uuid().safeParse(id).success) notFound();
        const [updated] = await db.update(userProjects)
            .set({ ...parsed.data, updatedAt: new Date() })
            .where(ownedProject(id, user.id))
            .returning({ id: userProjects.id });
        if (!updated) notFound();
    }

    revalidatePath('/projects');
    redirect('/projects');
}

export async function setProjectArchived(id: string, archived: boolean) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(id).success || typeof archived !== 'boolean') notFound();
    const now = new Date();
    const [updated] = await database().update(userProjects).set({ archivedAt: archived ? now : null, updatedAt: now })
        .where(ownedProject(id, user.id)).returning({ id: userProjects.id });
    if (!updated) notFound();

    revalidatePath('/projects');
    redirect(archived ? '/projects?view=archived' : '/projects');
}
