'use server';

import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { database } from '../../lib/db.ts';
import { hasOpenSubscription, projectBilling } from '../../lib/project-billing.ts';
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

export type ProjectFormState = { error?: string };

export async function saveProject(
    id: string | null,
    _state: ProjectFormState,
    form: FormData,
): Promise<ProjectFormState> {
    const user = await requireProjectUser();
    const parsed = fields.safeParse({
        name: form.get('name'),
        description: form.get('description'),
        environment: form.get('environment'),
        repository: form.get('repository'),
    });
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Check the project details.' };

    const db = database();
    if (id === null) {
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
    const result = await database().transaction(async (tx) => {
        const [project] = await tx.select({ id: userProjects.id }).from(userProjects)
            .where(ownedProject(id, user.id)).for('update');
        if (!project) return 'missing';
        if (archived) {
            const [billing] = await projectBilling(id, tx);
            if (hasOpenSubscription(billing)) return 'subscription';
        }
        await tx.update(userProjects).set({ archivedAt: archived ? now : null, updatedAt: now })
            .where(ownedProject(id, user.id));
        return 'updated';
    });
    if (result === 'missing') notFound();
    if (result === 'subscription') redirect(`/projects/${id}?billing=cancel-first`);

    revalidatePath('/projects');
    redirect(archived ? '/projects?view=archived' : '/projects');
}
