import { and, desc, eq, sql } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { connection } from 'next/server';
import { cache } from 'react';
import { z } from 'zod';
import { auth, googleAuthConfigured } from '../auth.ts';
import { database } from './db.ts';
import { incidentSourcesConfigured } from './project-incident-sources.ts';
import { projectSlackConfigured } from './project-slack-api.ts';
import { projectAgentPayments, projectIncidentSources, projectSlackLinks, userProjects, vscodeConnections } from './schema.ts';

export const projectUser = cache(async () => {
    await connection();
    const session = googleAuthConfigured() ? await auth() : null;
    return session?.user?.id ? session.user : null;
});

export async function requireProjectUser() {
    const user = await projectUser();
    if (!user) redirect('/');
    return user;
}

export function ownedProject(id: string, ownerSubject: string) {
    return and(eq(userProjects.id, id), eq(userProjects.ownerSubject, ownerSubject));
}

function linkState(saved: boolean, configured: boolean, matches = true) {
    if (!saved) return 'Not connected';
    if (!configured) return 'Unavailable';
    return matches ? 'Connected' : 'Reconnect';
}

export async function listProjects(owner: string, id?: string) {
    const rows = await database().select({
        project: userProjects,
        hasOrder: sql<boolean>`${projectAgentPayments.orderId} is not null`,
        paid: sql<boolean>`${projectAgentPayments.paidAt} is not null`,
        slack: { id: projectSlackLinks.id, channelName: projectSlackLinks.channelName },
        service: projectIncidentSources.service,
        sourceRepository: projectIncidentSources.repository,
        sourceEnvironment: projectIncidentSources.environment,
        hasGitHub: sql<boolean>`${projectIncidentSources.github} is not null`,
        hasGrafana: sql<boolean>`${projectIncidentSources.grafana} is not null`,
        vscode: sql<boolean>`exists (select 1 from ${vscodeConnections}
            where ${vscodeConnections.projectId} = ${userProjects.id}
            and ${vscodeConnections.connectedAt} is not null and ${vscodeConnections.revokedAt} is null)`,
    }).from(userProjects)
        .leftJoin(projectIncidentSources, eq(projectIncidentSources.projectId, userProjects.id))
        .leftJoin(projectSlackLinks, eq(projectSlackLinks.projectId, userProjects.id))
        .leftJoin(projectAgentPayments, eq(projectAgentPayments.projectId, userProjects.id))
        .where(id ? ownedProject(id, owner) : eq(userProjects.ownerSubject, owner))
        .orderBy(desc(userProjects.updatedAt), userProjects.id);

    const configured = incidentSourcesConfigured();
    return rows.map(({ project, vscode, sourceEnvironment, sourceRepository, ...state }) => ({
        ...project, ...state,
        links: {
            github: linkState(state.hasGitHub, configured, !!sourceRepository && sourceRepository === project.repository),
            grafana: linkState(state.hasGrafana, configured, sourceEnvironment === project.environment),
            slack: linkState(!!state.slack, projectSlackConfigured()),
            vscode: linkState(vscode, true),
        },
    }));
}

export async function requireProject(id: string) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(id).success) notFound();
    const [project] = await listProjects(user.id, id);
    if (!project) notFound();
    return project;
}
