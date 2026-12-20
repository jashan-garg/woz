'use strict';

const { execFile } = require('node:child_process');
const { realpath } = require('node:fs/promises');
const { isAbsolute, relative, sep } = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const maxAttachment = 24_000;
const maxCombined = 40_000;
const sourceLanguages = new Set([
    'c', 'clojure', 'cpp', 'csharp', 'dart', 'elixir', 'go', 'haskell', 'java', 'javascript', 'javascriptreact',
    'kotlin', 'lua', 'php', 'python', 'r', 'ruby', 'rust', 'scala', 'shellscript', 'sql', 'swift', 'typescript', 'typescriptreact',
]);

function canIncludeActiveFile(name, language, length) {
    return length > 0 && length <= maxAttachment && name.length <= 240 && sourceLanguages.has(language) &&
        !name.split('/').some((part) => part.startsWith('.') || /^(?:credentials?|secrets?|private[-_]?keys?)(?:[._-]|$)/i.test(part));
}

function inside(root, target) {
    const path = relative(root, target);
    return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

async function relativeFile(folder, file, otherFolders = []) {
    const [root, target, ...otherRoots] = await Promise.all([folder, file, ...otherFolders].map((path) => realpath(path)));
    const inAnotherFolder = otherRoots.some((member) => member !== root && inside(root, member) && inside(member, target));
    if (!inside(root, target) || root === target || inAnotherFolder) {
        throw new Error('Choose a file inside the linked workspace folder.');
    }
    return relative(root, target).split(sep).join('/');
}

function git(folder, args, maxBuffer = 300_000) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    return exec('git', ['-c', 'core.fsmonitor=false', ...args], {
        cwd: folder, env: { ...env, GIT_OPTIONAL_LOCKS: '0' }, timeout: 6500, maxBuffer,
    });
}

async function workspaceDiff(folder, otherFolders = []) {
    try {
        const root = await realpath(folder);
        const { stdout } = await git(root, ['rev-parse', '--show-toplevel']);
        if (!inside(await realpath(stdout.replace(/\r?\n$/, '')), root)) {
            throw new Error('Workspace is outside the Git repository.');
        }

        const otherRoots = await Promise.all(otherFolders.map((member) => realpath(member)));
        const excluded = otherRoots.filter((member) => member !== root && inside(root, member))
            .map((member) => ':(exclude,literal)' + relative(root, member).split(sep).join('/'));
        const paths = ['--', '.', ...excluded];

        const head = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(() => true, (error) => {
            if (error.code === 1) return false;
            throw error;
        });
        const command = ['diff', '--relative', '--no-ext-diff', '--no-textconv', '--no-renames', '--ignore-submodules=all'];
        if (head) return (await git(root, [...command, 'HEAD', ...paths])).stdout;

        const [staged, unstaged] = await Promise.all([
            git(root, [...command, '--cached', ...paths]),
            git(root, [...command, ...paths]),
        ]);
        return [staged.stdout, unstaged.stdout].filter(Boolean).join('\n');
    } catch (error) {
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('The Git diff is too large. Attach a smaller selection.');
        throw new Error('Could not read Git changes in the linked workspace folder.');
    }
}

function attachment(kind, name, text) {
    if (!text.trim()) throw new Error('There is no content to attach.');
    if (name.length > 240 || text.length > maxAttachment) throw new Error('This attachment is too large. Attach a smaller selection.');
    return { kind, name, text };
}

function stageAttachment(current, item) {
    const updated = [...current.filter(({ kind, name }) => item.kind !== kind || item.name !== name), item];
    if (updated.length > 3 || updated.reduce((total, value) => total + value.text.length, 0) > maxCombined) {
        throw new Error('Remove an attachment before adding more context.');
    }
    return updated;
}

module.exports = { relativeFile, workspaceDiff, attachment, stageAttachment, canIncludeActiveFile, git };
