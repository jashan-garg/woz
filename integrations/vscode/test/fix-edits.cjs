'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { anchoredChanges } = require('../fix-edits.cjs');

test('builds a preview with separate edits and preserves the document line endings', () => {
    const original = 'one\r\ntwo\r\nthree\r\nfour\r\n';
    const result = anchoredChanges(original, [
        { before: 'one\ntwo', after: 'first\nsecond' },
        { before: 'four', after: 'last' },
    ]);
    assert.equal(result.updated, 'first\r\nsecond\r\nthree\r\nlast\r\n');
    assert.deepEqual(result.changes.map(({ start, end }) => original.slice(start, end)), ['one\r\ntwo', 'four']);
});

test('rejects stale, ambiguous, and overlapping snippets before editing a document', () => {
    assert.throws(() => anchoredChanges('same same', [{ before: 'same', after: 'change' }]), /ambiguous/);
    assert.throws(() => anchoredChanges('old', [{ before: 'missing', after: 'change' }]), /missing/);
    assert.throws(() => anchoredChanges('abcde', [{ before: 'abc', after: 'ab' }, { before: 'cde', after: 'de' }]), /overlap/);
});
