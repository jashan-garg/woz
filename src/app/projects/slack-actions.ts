'use server';

import { randomBytes } from 'node:crypto';
import { and, isNull } from 'drizzle-orm';
import { encode } from 'next-auth/jwt';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { required } from '../../lib/config.ts';
import { database } from '../../lib/db.ts';
import { ownedProject, requireProjectUser } from '../../lib/projects.ts';
import { projectSlackConfigured, slackCallbackPath, slackCallbackUrl, slackScopes, slackStateCookie } from '../../lib/project-slack-api.ts';
import { removeSlackLink } from '../../lib/project-slack-links.ts';
import { userProjects } from '../../lib/schema.ts';

export async function connectSlack(projectId: string) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(projectId).success) notFound();
    const [project] = await database().select({ id: userProjects.id }).from(userProjects)
        .where(and(ownedProject(projectId, user.id), isNull(userProjects.archivedAt)));
    if (!project) notFound();
    if (!projectSlackConfigured()) redirect(`/projects/${projectId}?slack=unavailable`);

    const state = randomBytes(32).toString('base64url');
    const maxAge = 600;
    const secret = required('AUTH_SECRET');
    const cookie = await encode({
        secret, salt: slackStateCookie, maxAge, token: { sub: user.id, projectId, state },
    });
    (await cookies()).set(slackStateCookie, cookie, {
        path: slackCallbackPath, httpOnly: true, secure: new URL(slackCallbackUrl()).protocol === 'https:', sameSite: 'lax', maxAge,
    });
    const params = new URLSearchParams({
        client_id: required('WOZ_SLACK_CLIENT_ID'), scope: slackScopes.join(','), redirect_uri: slackCallbackUrl(), state,
    });
    redirect(`https://slack.com/oauth/v2/authorize?${params}`);
}

export async function disconnectSlack(projectId: string, linkId: string) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(projectId).success || !z.uuid().safeParse(linkId).success) notFound();
    if (!await removeSlackLink(projectId, user.id, linkId)) notFound();
    redirect(`/projects/${projectId}`);
}
