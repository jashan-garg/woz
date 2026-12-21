import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { projectUser } from '../../../../lib/projects.ts';
import extension from '../../../../../integrations/vscode/package.json';

export async function GET() {
    if (!await projectUser()) return new Response(null, { status: 401 });
    const vsix = await readFile(join(process.cwd(), 'integrations/woz-projects.vsix'));
    return new Response(vsix, { headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename="woz-projects-${extension.version}.vsix"`,
        'cache-control': 'private, no-store',
    } });
}
