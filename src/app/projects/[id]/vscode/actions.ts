'use server';

import { takeQuota } from '../../../../lib/rate-limit.ts';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { requireProjectUser } from '../../../../lib/projects.ts';
import { issueVscodeCode, revokeVscodeConnection } from '../../../../lib/vscode-connections.ts';

export type CodeState = { code?: string; error?: string };

export async function generateVscodeCode(projectId: string, _previous: CodeState): Promise<CodeState> {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(projectId).success) notFound();
    if (!await takeQuota(user.id, 'pair', 6)) return { error: 'Please wait a minute before generating a new code.' };
    const code = await issueVscodeCode(projectId, user.id);
    if (!code) return { error: 'Open an active project you own to generate a connection code.' };
    return { code };
}

export async function revokeVscode(projectId: string, connectionId: string) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(connectionId).success) notFound();
    if (!await revokeVscodeConnection(projectId, user.id, connectionId)) notFound();
    redirect(`/projects/${projectId}/vscode`);
}
