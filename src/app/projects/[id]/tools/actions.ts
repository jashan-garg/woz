'use server';

import { takeQuota } from '../../../../lib/rate-limit.ts';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { agentAvailable } from '../../../../lib/agent-access.ts';
import { database } from '../../../../lib/db.ts';
import { apiCheckInput, checkProjectApi, type ApiCheckResult } from '../../../../lib/project-api-check.ts';
import { readCurrentProjectDeployment } from '../../../../lib/project-github.ts';
import { storedGitHubSource, openIncidentSource, type GitHubSource } from '../../../../lib/project-incident-sources.ts';
import { projectUpgradeReport, selectedPackages, type UpgradeReport } from '../../../../lib/project-upgrades.ts';
import { ownedProject, requireProjectUser } from '../../../../lib/projects.ts';
import { projectIncidentSources, userProjects } from '../../../../lib/schema.ts';

type ToolState = { error?: string; revision?: string };
export type ApiState = ToolState & { result?: ApiCheckResult };
export type UpgradeState = ToolState & { report?: UpgradeReport };

type ToolConnection = { error: string } | {
    source: GitHubSource;
    deployment: NonNullable<Awaited<ReturnType<typeof readCurrentProjectDeployment>>>;
};

async function getConnection(id: string, tool: 'api' | 'upgrades'): Promise<ToolConnection> {
    const user = await requireProjectUser();
    if (!z.uuid().safeParse(id).success) notFound();

    const column = tool === 'api' ? projectIncidentSources.apiCheckedAt : projectIncidentSources.upgradesCheckedAt;
    const now = new Date();
    const cooldown = new Date(now.getTime() - (tool === 'api' ? 15_000 : 60_000));
    const claim = await database().transaction(async (tx) => {
        const [project] = await tx.select({ repository: userProjects.repository, environment: userProjects.environment })
            .from(userProjects).where(and(ownedProject(id, user.id), isNull(userProjects.archivedAt), agentAvailable()))
            .for('update');
        if (!project) return { error: 'An active project agent is required.' };
        if (!project.repository) return { error: 'Connect GitHub under Project connections first.' };

        const [connection] = await tx.select({ github: projectIncidentSources.github }).from(projectIncidentSources)
            .where(and(eq(projectIncidentSources.projectId, id), eq(projectIncidentSources.repository, project.repository)));
        if (!connection?.github) return { error: 'Connect GitHub under Project connections first.' };
        const [updated] = await tx.update(projectIncidentSources)
            .set(tool === 'api' ? { apiCheckedAt: now } : { upgradesCheckedAt: now })
            .where(and(eq(projectIncidentSources.projectId, id), or(isNull(column), lt(column, cooldown))))
            .returning({ id: projectIncidentSources.projectId });
        if (!updated) return { error: 'Wait a moment before running this check again.' };
        return { project, github: connection.github };
    });
    if ('error' in claim) return { error: claim.error ?? 'Project tools are unavailable.' };

    if (tool === 'upgrades' && !await takeQuota(id, 'upgrade-review', 8, 3600)) return { error: 'Hourly review limit reached.' };
    let source;
    try {
        source = openIncidentSource(claim.github, id, 'github', storedGitHubSource);
    } catch {
        return { error: 'Could not open the GitHub connection. Reconnect it under Project connections.' };
    }
    if (source.repository !== claim.project.repository) return { error: 'Reconnect GitHub for the current repository.' };

    try {
        const deployment = await readCurrentProjectDeployment(source, claim.project.environment);
        if (!deployment) return { error: 'No current successful GitHub deployment was found for this environment.' };
        return { source, deployment };
    } catch {
        return { error: 'Could not read deployment history. Check this project’s GitHub connection.' };
    }
}

export async function runApiCheck(id: string, _state: ApiState, form: FormData): Promise<ApiState> {
    const input = apiCheckInput.safeParse({ path: form.get('path'), status: form.get('status'), contains: form.get('contains') });
    if (!input.success) return { error: 'Enter a relative endpoint path such as /health, an HTTP status from 200 to 599, and optional response text.' };
    const connection = await getConnection(id, 'api');
    if ('error' in connection) return connection;
    const { deployment } = connection;
    if (!deployment.url) return { error: 'Add a public HTTPS environment URL to the successful GitHub deployment status.' };
    try {
        const result = await checkProjectApi(deployment.url, input.data);
        return { result, revision: deployment.sha };
    } catch {
        return { error: 'The check could not complete. Verify that the deployment URL is public HTTPS, the endpoint responds within seven seconds and any checked body fits in 64 KB.' };
    }
}

export async function runUpgradeReview(id: string, _state: UpgradeState, form: FormData): Promise<UpgradeState> {
    const value = form.get('packages');
    const names = typeof value === 'string' ? value.split(/[\s,]+/).filter(Boolean) : [];
    const input = selectedPackages.safeParse([...new Set(names)]);
    if (!input.success) return { error: 'Enter up to eight public npm package names from this project.' };
    const connection = await getConnection(id, 'upgrades');
    if ('error' in connection) return connection;
    try {
        const report = await projectUpgradeReport(connection.source, connection.deployment.sha, input.data);
        return { report, revision: connection.deployment.sha };
    } catch {
        return { error: 'Could not read the root package.json from the deployed GitHub revision.' };
    }
}
