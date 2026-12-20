'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdir, mkdtemp, rm, symlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { canIncludeActiveFile, relativeFile, workspaceDiff } = require('../workspace-context.cjs');

test('automatic context includes bounded source and skips private files and configuration', () => {
    assert.equal(canIncludeActiveFile('src/quote.ts', 'typescript', 155), true);
    assert.equal(canIncludeActiveFile('src/quote.ts', 'typescript', 24_001), false);
    assert.equal(canIncludeActiveFile('.env', 'typescript', 155), false);
    assert.equal(canIncludeActiveFile('secrets/config.ts', 'typescript', 155), false);
    assert.equal(canIncludeActiveFile('settings.json', 'json', 155), false);
});

test('file and diff attachments stay inside the selected workspace folder', async (t) => {
    const repo = await mkdtemp(join(tmpdir(), 'woz-workspace-'));
    t.after(() => rm(repo, { recursive: true, force: true }));
    const alpha = join(repo, 'alpha');
    const beta = join(repo, 'beta');
    const nested = join(alpha, 'nested');
    await Promise.all([mkdir(nested, { recursive: true }), mkdir(beta)]);
    const directories = [alpha, beta, nested];
    const files = directories.map((directory) => join(directory, 'code.txt'));
    await Promise.all(files.map((path) => writeFile(path, 'original\n')));

    const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
    git('init', '--quiet');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Fixture');
    await Promise.all(files.map((path, i) => writeFile(path, ['ALPHA_CHANGE\n', 'BETA_CHANGE\n', 'NESTED_CHANGE\n'][i])));
    git('add', 'alpha/code.txt');

    const diff = await workspaceDiff(alpha, [beta, nested]);
    assert.match(diff, /^diff --git a\/code.txt b\/code.txt/m);
    assert.match(diff, /ALPHA_CHANGE/);
    assert.doesNotMatch(diff, /BETA_CHANGE|NESTED_CHANGE/);
    assert.match(await workspaceDiff(nested, [alpha, beta]), /NESTED_CHANGE/);
    assert.equal(await relativeFile(alpha, files[0], [beta, nested]), 'code.txt');

    const links = [join(alpha, 'sibling-link'), join(alpha, 'nested-link')];
    await Promise.all(links.map((path, i) => symlink(files[i + 1], path, 'file')));
    for (const link of links) {
        await assert.rejects(relativeFile(alpha, link, [beta, nested]), /inside the linked workspace/);
    }
});
