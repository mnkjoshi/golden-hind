import { test } from 'node:test';
import assert from 'node:assert/strict';
import { introsUrl, parseIntros } from '../lib/intros.js';

test('introsUrl builds movie and episode queries', () => {
    assert.equal(introsUrl(550), 'https://api.theintrodb.org/v4/media?tmdb_id=550');
    assert.equal(introsUrl(1396, 1, 1), 'https://api.theintrodb.org/v4/media?tmdb_id=1396&type=tv&season=1&episode=1');
});

test('parseIntros converts the first window of each kind to seconds', () => {
    // Live shape from theintrodb (Fight Club): the intro has no start, the credits no end.
    assert.deepEqual(parseIntros({
        intro: [{ start_ms: null, end_ms: 119000 }],
        credits: [{ start_ms: 8146833, end_ms: null }],
    }), { intro: { start: 0, end: 119 }, credits: { start: 8146.833, end: null } });
});

test('parseIntros takes the first entry and tolerates missing or junk data', () => {
    const multi = parseIntros({ intro: [{ start_ms: 1000, end_ms: 2000 }, { start_ms: 9000, end_ms: 9500 }] });
    assert.deepEqual(multi.intro, { start: 1, end: 2 });
    assert.deepEqual(parseIntros(null), { intro: null, credits: null });
    assert.deepEqual(parseIntros({ error: 'no submissions for this media', code: 'no_submissions' }), { intro: null, credits: null });
    assert.deepEqual(parseIntros({ intro: [{ start_ms: null, end_ms: null }] }), { intro: null, credits: null });
    assert.deepEqual(parseIntros({ credits: [{ start_ms: null, end_ms: 5000 }] }).credits, { start: null, end: 5 });
});