'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdir, mkdtemp, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { projectFiles, formatProjectFiles } = require('../project-context.cjs');

test('project search selects relevant code and follows imports within the linked folder', async (t) => {
    const temp = await mkdtemp(join(tmpdir(), 'woz-source-'));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const root = join(temp, 'alpha');
    const beta = join(temp, 'beta');
    const nested = join(root, 'other-project');
    await Promise.all([mkdir(join(root, 'src'), { recursive: true }), mkdir(beta), mkdir(nested, { recursive: true })]);
    const files = [
        [join(root, '.gitignore'), 'ignored.ts\n'],
        [join(root, 'src', 'quoteRoute.ts'), 'import { pricing } from "./pricing.js";\nexport const quoteRoute = pricing;\n'],
        [join(root, 'src', 'pricing.ts'), 'export { value as pricing } from "./money.js";\n'],
        [join(root, 'src', 'money.ts'), 'export const value = 1937; // ALPHA_UNIT_PRICE\n'],
        [join(root, 'src', 'diversion.ts'), 'export const unrelated = 0;'],
        [join(root, 'ignored.ts'), 'export const quoteRoute = "GIT_IGNORED";'],
        [join(root, 'secrets.ts'), 'export const quoteRoute = "CREDENTIALS";'],
        [join(beta, 'route.ts'), 'export const quoteRoute = "BETA_PRIVATE";'],
        [join(nested, 'route.ts'), 'export const quoteRoute = "NESTED_PRIVATE";'],
    ];
    await Promise.all(files.map(([path, content]) => writeFile(path, content)));
    await symlink(join(beta, 'route.ts'), join(root, 'src', 'link.ts'), 'file');
    execFileSync('git', ['init', '--quiet'], { cwd: temp });

    const context = formatProjectFiles(await projectFiles(root, [nested, beta], 'Explain what quoteRoute calls', [], null, 2000));
    assert.match(context, /File: src\/quoteRoute\.ts/);
    assert.match(context, /File: src\/pricing\.ts/);
    assert.match(context, /File: src\/money\.ts[\s\S]*ALPHA_UNIT_PRICE/);
    assert.doesNotMatch(context, /GIT_IGNORED|CREDENTIALS|BETA_PRIVATE|NESTED_PRIVATE/);
    assert.ok(context.length <= 2000);

    const excluded = formatProjectFiles(await projectFiles(root, [nested, beta], 'Explain the quoteRoute and its price',
        [], 'src/quoteRoute.ts', 800));
    assert.doesNotMatch(excluded, /File: src\/quoteRoute\.ts/);
    assert.match(excluded, /File: src\/pricing\.ts/);
    assert.deepEqual(await projectFiles(root, [nested, beta], 'hi!', [], null, 2000), []);
});
