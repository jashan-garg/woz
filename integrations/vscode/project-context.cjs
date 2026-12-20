'use strict';

const { constants } = require('node:fs');
const { open, readdir, realpath } = require('node:fs/promises');
const { isAbsolute, join, relative, sep, posix } = require('node:path');
const { git } = require('./workspace-context.cjs');

const ignoredDirectories = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage', 'target', '__pycache__']);
const sourceSuffixes = new Set(['.c', '.cc', '.clj', '.cpp', '.cs', '.dart', '.ex', '.exs', '.go', '.h', '.hpp',
    '.html', '.css', '.java', '.js', '.cjs', '.mjs', '.jsx', '.kt', '.lua', '.php', '.py', '.rb', '.rs', '.sh',
    '.sql', '.swift', '.ts', '.cts', '.mts', '.tsx', '.vue', '.svelte']);
const manifests = new Set(['package.json', 'tsconfig.json', 'pyproject.toml', 'go.mod', 'Cargo.toml']);
const importSuffixes = ['', '.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs', '.json'];
const entryName = /^(?:index|main|app|server|routes?|router|urls|__init__)\.[^.]+$/i;
const skipWords = new Set(['about', 'after', 'also', 'code', 'does', 'each', 'explain', 'file', 'files', 'from',
    'hello', 'here', 'just', 'look', 'make', 'please', 'project', 'that', 'their', 'them', 'then', 'there',
    'these', 'this', 'together', 'using', 'what', 'when', 'where', 'which', 'with', 'work', 'works', 'would']);
const maxScannedFiles = 320;
const maxLookupBytes = 12_000;
const maxExcerpt = 4800;

function ignoredPart(part) {
    return !part || part.startsWith('.') || ignoredDirectories.has(part.toLowerCase()) ||
        /^(?:credentials?|secrets?|private[-_]?keys?)(?:[._-]|$)/i.test(part);
}

function sourcePath(path) {
    if (path.length > 240 || /[\\\x00-\x1f]/.test(path)) return false;
    const parts = path.split('/');
    const base = parts.at(-1);
    return !parts.some(ignoredPart) && !/\.min\.[^.]+$/i.test(base) &&
        (manifests.has(base) || sourceSuffixes.has(posix.extname(base).toLowerCase()));
}

async function walk(root, blocked) {
    const files = [];
    const dirs = [''];
    for (let i = 0; i < dirs.length && i < 2500 && files.length < 10_000; i++) {
        const dir = dirs[i];
        const entries = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (ignoredPart(entry.name)) continue;
            const name = dir ? dir + '/' + entry.name : entry.name;
            if (blocked(name)) continue;
            if (entry.isDirectory()) dirs.push(name);
            else if (entry.isFile() && sourcePath(name)) files.push(name);
        }
    }
    return files;
}

async function catalog(root, blocked) {
    const inGit = await git(root, ['rev-parse', '--is-inside-work-tree']).then(({ stdout }) => stdout.trim() === 'true', (error) => {
        if (error.code === 128) return false;
        throw error;
    });
    if (!inGit) return walk(root, blocked);
    const { stdout } = await git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '.'], 2_000_000);
    return stdout.split('\0').filter((path) => sourcePath(path) && !blocked(path));
}

function words(value) {
    return value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
}

function fileScore(file, terms) {
    const tokens = new Set(words(file));
    const base = posix.basename(file);
    const explicit = terms.some((term) => term === base.toLowerCase().slice(0, -posix.extname(base).length));
    const mentions = terms.filter((term) => tokens.has(term)).length;
    return mentions * 13 + (explicit ? 16 : 0) + (entryName.test(base) ? 4 : 0) + (manifests.has(base) ? 1 : 0);
}

async function readSource(root, name) {
    const path = join(root, name);
    let handle;
    try {
        if (await realpath(path) !== path) return null;
        handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
        if (!(await handle.stat()).isFile()) return null;
        const bytes = Buffer.alloc(maxLookupBytes + 1);
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
        const text = bytes.subarray(0, bytesRead).toString('utf8');
        return text.trim() && !text.includes('\0') ? { text, partial: bytesRead > maxLookupBytes } : null;
    } catch {
        return null;
    } finally {
        await handle?.close();
    }
}

function localImports(file, source, paths) {
    const found = new Set();
    const imports = /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)(["'])(\.{1,2}\/[^"'\r\n]+)\1/g;
    for (const [, , target] of source.matchAll(imports)) {
        const base = posix.normalize(posix.join(posix.dirname(file), target));
        const withoutJs = base.replace(/\.(?:[cm]?js|jsx)$/, '');
        const candidates = [
            base, ...importSuffixes.map((suffix) => withoutJs + suffix),
            ...importSuffixes.slice(1).map((suffix) => posix.join(base, 'index' + suffix)),
        ];
        const resolved = candidates.find((candidate) => paths.has(candidate));
        if (resolved) found.add(resolved);
    }
    return found;
}

function excerpt(source, terms) {
    if (source.text.length <= maxExcerpt && !source.partial) return source.text;
    const lines = source.text.split('\n');
    const hit = lines.findIndex((line) => {
        const tokens = new Set(words(line));
        return terms.some((term) => tokens.has(term));
    });
    const start = Math.max(0, hit - 8);
    const text = lines.slice(start).join('\n').slice(0, maxExcerpt);
    return '[Excerpt starting at line ' + (start + 1) + ']\n' + text + '\n[Excerpt ends]';
}

async function projectFiles(folder, otherFolders, question, attachments, excludedFile, characterBudget) {
    const root = await realpath(folder);
    const otherRoots = await Promise.all(otherFolders.map((path) => realpath(path)));
    const children = otherRoots.map((path) => relative(root, path).split(sep).join('/')).filter((path) =>
        path && path !== '..' && !path.startsWith('../') && !isAbsolute(path));
    const blocked = (name) => name === excludedFile || children.some((path) => name === path || name.startsWith(path + '/'));
    const paths = new Set(await catalog(root, blocked));
    const terms = [...new Set(words(question).filter((word) => word.length > 2 && !skipWords.has(word)))].slice(0, 32);
    if (!paths.size || /^\s*(?:hi|hey|hello|thanks|thank you)[!?.\s]*$/i.test(question)) return [];

    const explicit = new Set();
    const queue = [];
    for (const item of attachments) {
        if (item.kind === 'diff') continue;
        const name = item.kind === 'selection' ? item.name.replace(/:\d+$/, '') : item.name;
        explicit.add(name);
        queue.push(...localImports(name, item.text, paths));
    }

    const ordered = [...paths].filter((name) => !explicit.has(name)).map((name) => ({ name, score: fileScore(name, terms) }))
        .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    const scanned = new Map();
    for (let i = 0; i < Math.min(ordered.length, maxScannedFiles); i += 16) {
        const batch = ordered.slice(i, Math.min(i + 16, maxScannedFiles));
        await Promise.all(batch.map(async (candidate) => {
            const source = await readSource(root, candidate.name);
            if (!source) return;
            scanned.set(candidate.name, source);
            const tokens = new Set(words(source.text));
            candidate.score += terms.filter((term) => tokens.has(term)).length * 3;
        }));
    }
    ordered.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
    // Interleave the strongest search results with imports from the editor.
    queue.unshift(...ordered.slice(0, 2).map(({ name }) => name));
    const pending = new Set(queue);
    const visited = new Set(explicit);
    const sections = [];
    let length = 0;
    let fallback = 0;
    while (sections.length < 8 && length < characterBudget) {
        const name = queue.shift() ?? ordered[fallback++]?.name;
        if (!name) break;
        if (visited.has(name)) continue;
        visited.add(name);
        const source = scanned.get(name) ?? await readSource(root, name);
        if (!source) continue;
        const prefix = 'File: ' + name + '\n';
        const body = excerpt(source, terms);
        const available = characterBudget - length - prefix.length - 2;
        if (available < 100) break;
        const excerptEnd = '\n[Excerpt ends]';
        const text = body.length <= available ? body : body.slice(0, available - excerptEnd.length) + excerptEnd;
        sections.push({ path: name, text });
        length += prefix.length + text.length + 2;
        const dependencies = [...localImports(name, source.text, paths)].filter((dependency) => !visited.has(dependency) && !pending.has(dependency));
        for (const dependency of dependencies) pending.add(dependency);
        queue.unshift(...dependencies);
    }
    return sections;
}

function formatProjectFiles(files) {
    return files.map(({ path, text }) => 'File: ' + path + '\n' + text).join('\n\n');
}

module.exports = { projectFiles, formatProjectFiles, sourcePath };
