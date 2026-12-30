import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lmscriptSlugGuesses, lmscriptEpisodeId, pickLmscriptStream } from '../lib/lmscript.js';

test('lmscriptSlugGuesses uses the imdb digits, then the year and a year either side', () => {
    assert.deepEqual(lmscriptSlugGuesses('tt0903747', 'breaking-bad', 2008), [
        '0903747-breaking-bad-2008', '0903747-breaking-bad-2007', '0903747-breaking-bad-2009',
    ]);
    assert.deepEqual(lmscriptSlugGuesses('tt32558705', 'the-hunger-games-sunrise-on-the-reaping', 2026)[0],
        '32558705-the-hunger-games-sunrise-on-the-reaping-2026');
});

test('lmscriptSlugGuesses gives nothing without an imdb id or title', () => {
    assert.deepEqual(lmscriptSlugGuesses(null, 'x', 2000), []);
    assert.deepEqual(lmscriptSlugGuesses('tt1', '', 2000), []);
});

test('lmscriptEpisodeId finds the episode by season and number', () => {
    const episodes = [
        { id: 26382, season: 5, episode: 15 },
        { id: 31518, season: 5, episode: 16 },
        { id: 34331, season: 3, episode: 9 },
    ];
    assert.equal(lmscriptEpisodeId(episodes, 5, 15), '26382');
    assert.equal(lmscriptEpisodeId(episodes, '3', '9'), '34331');
    assert.equal(lmscriptEpisodeId(episodes, 5, 1), null);
    assert.equal(lmscriptEpisodeId(undefined, 1, 1), null);
});

test('pickLmscriptStream prefers 1080p, then 720p, then 480p', () => {
    assert.equal(pickLmscriptStream({ '1080p': 'a', '720p': 'b', '480p': 'c' }), 'a');
    assert.equal(pickLmscriptStream({ '720p': 'b', '480p': 'c' }), 'b');
    assert.equal(pickLmscriptStream({ '480p': 'c' }), 'c');
    assert.equal(pickLmscriptStream({}), null);
    assert.equal(pickLmscriptStream(undefined), null);
});
