'use server';

import { randomUUID } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { database } from '../../../../lib/db.ts';
import { verifyGitHubSource } from '../../../../lib/project-github.ts';
import {
    githubSource, grafanaSource, incidentSourcesConfigured, sealIncidentSource,
} from '../../../../lib/project-incident-sources.ts';
import { verifyGrafanaSource } from '../../../../lib/project-telemetry.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { projectIncidentSources, userProjects } from '../../../../lib/schema.ts';

export type SourceState = { error?: string };

async function activeProject(id: string) {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(id).success) notFound();
    const scope = and(ownedProject(id, user.id), isNull(userProjects.archivedAt));
    const [project] = await database().select({ environment: userProjects.environment }).from(userProjects).where(scope);
    if (!project) notFound();
    return { scope, environment: project.environment };
}

function filePaths(value: FormDataEntryValue | null) {
    return typeof value === 'string' ? value.split(/\r?\n/).map((path) => path.trim()).filter(Boolean) : [];
}

export async function saveIncidentSource(
    id: string, provider: 'github' | 'grafana', _state: SourceState, form: FormData,
): Promise<SourceState> {
    const { scope, environment } = await activeProject(id);
    if (!incidentSourcesConfigured()) return { error: 'Incident sources are unavailable.' };

    let connection: { repository?: string; github?: string; grafana?: string; environment?: string; service?: string };
    if (provider === 'github') {
        const [testPath, ...additionalTestPaths] = filePaths(form.get('testPath'));
        const parsed = githubSource.safeParse({
            repository: form.get('repository'), token: form.get('token'),
            sourcePath: form.get('sourcePath'), testPath, additionalTestPaths,
            supportPaths: filePaths(form.get('supportPaths')),
        });
        if (!parsed.success) return { error: 'Enter the repository and token, a source file, and up to eight Node test files and sixteen supporting files. Use distinct paths.' };
        try {
            await verifyGitHubSource(parsed.data, environment);
        } catch {
            return { error: 'GitHub verification failed. Check repository access, the file paths and bundle size, and Contents and Deployments read permissions.' };
        }
        connection = { repository: parsed.data.repository, github: sealIncidentSource(parsed.data, id, 'github') };
    } else if (provider === 'grafana') {
        const parsed = grafanaSource.safeParse({
            service: form.get('service'), token: form.get('token'),
            logsUrl: form.get('logsUrl'), logsUser: form.get('logsUser'),
            metricsUrl: form.get('metricsUrl'), metricsUser: form.get('metricsUser'),
            tracesUrl: form.get('tracesUrl'), tracesUser: form.get('tracesUser'),
            errorField: form.get('errorField'), errorMetric: form.get('errorMetric'),
        });
        if (!parsed.success) return { error: 'Enter Grafana Cloud HTTPS query URLs, tenant IDs, a read token, and valid service, field and metric names.' };
        const failed = await verifyGrafanaSource(parsed.data, environment);
        if (failed.length) return { error: `Could not query Grafana ${failed.join(', ')}. Check the endpoint, tenant ID and read scope for each signal.` };
        connection = { environment, service: parsed.data.service, grafana: sealIncidentSource(parsed.data, id, 'grafana') };
    } else {
        return { error: 'Unknown incident source.' };
    }

    const saved = await database().transaction(async (tx) => {
        const [current] = await tx.select({ environment: userProjects.environment }).from(userProjects).where(scope).for('update');
        if (current?.environment !== environment) return false;
        const change = { ...connection, revision: randomUUID() };
        await tx.insert(projectIncidentSources).values({ projectId: id, ...change })
            .onConflictDoUpdate({ target: projectIncidentSources.projectId, set: change });
        if (connection.repository) {
            await tx.update(userProjects).set({ repository: connection.repository, updatedAt: new Date() }).where(scope);
        }
        return true;
    });
    if (!saved) return { error: 'The project changed during verification. Reload and connect again.' };
    redirect(`/projects/${id}/sources`);
}

export async function disconnectIncidentSource(id: string, provider: 'github' | 'grafana') {
    const { scope } = await activeProject(id);
    await database().transaction(async (tx) => {
        const [project] = await tx.select({ id: userProjects.id }).from(userProjects).where(scope).for('update');
        if (!project) notFound();
        const change = provider === 'github' ? { github: null, repository: null }
            : { grafana: null, environment: null, service: null };
        await tx.update(projectIncidentSources).set({ ...change, revision: randomUUID() }).where(eq(projectIncidentSources.projectId, id));
    });
    redirect(`/projects/${id}/sources`);
}
