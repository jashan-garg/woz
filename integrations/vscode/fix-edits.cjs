'use strict';

function anchoredChanges(source, edits) {
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const normalize = (text) => text.replace(/\r?\n/g, eol);
    const changes = edits.map(({ before, after }) => {
        const original = normalize(before);
        const replacement = normalize(after);
        const start = source.indexOf(original);
        if (!original.trim() || original === replacement || start < 0 || source.indexOf(original, start + 1) !== -1) {
            throw new Error('A proposed edit is missing or ambiguous. Ask Woz to regenerate the fix.');
        }
        return { start, end: start + original.length, replacement };
    }).sort((a, b) => a.start - b.start);
    const parts = [];
    let cursor = 0;
    for (const { start, end, replacement } of changes) {
        if (start < cursor) throw new Error('Two proposed edits overlap. Ask Woz to regenerate the fix.');
        parts.push(source.slice(cursor, start), replacement);
        cursor = end;
    }
    parts.push(source.slice(cursor));
    return { changes, updated: parts.join('') };
}

module.exports = { anchoredChanges };
