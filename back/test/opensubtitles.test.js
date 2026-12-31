import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { osSearchParams, osTracks, osSubtitleText } from '../lib/opensubtitles.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

test('osSearchParams keys TV by series tmdb id + season/episode, movies by their own', () => {
    const tv = new URLSearchParams(osSearchParams({ tmdbId: 224377, mediaType: 'tv', season: 1, episode: 2 }));
    assert.equal(tv.get('parent_tmdb_id'), '224377');
    assert.equal(tv.get('season_number'), '1');
    assert.equal(tv.get('episode_number'), '2');
    assert.equal(tv.get('tmdb_id'), null);
    const movie = new URLSearchParams(osSearchParams({ tmdbId: 224377, mediaType: 'movie' }));
    assert.equal(movie.get('tmdb_id'), '224377');
    assert.equal(movie.get('type'), 'movie');
    assert.equal(movie.get('season_number'), null);
});

test('osTracks maps search payloads and skips unusable entries', () => {
    const payload = { data: [
        { attributes: { language: 'en', files: [{ file_id: 111, file_name: 'a.srt' }] } },
        { attributes: { language: 'pt-BR', files: [{ file_id: 222 }] } },
        { attributes: { language: 'fr' } },                       // no files
        { attributes: { files: [{ file_id: 333 }] } },            // no language
        { attributes: null },
    ] };
    assert.deepEqual(osTracks(payload, 'https://ghb.mnkjoshi.ca'), [
        { file: 'https://ghb.mnkjoshi.ca/os-subs/111', language: 'en' },
        { file: 'https://ghb.mnkjoshi.ca/os-subs/222', language: 'pt-BR' },
    ]);
    assert.deepEqual(osTracks(null, 'https://x'), []);
    assert.deepEqual(osTracks({ data: 'nope' }, 'https://x'), []);
});

test('osSubtitleText downloads through the link and caches per file id', async () => {
    const calls = [];
    globalThis.fetch = async (url, opts) => {
        calls.push(String(url));
        if (String(url).endsWith('/download')) return new Response(JSON.stringify({ link: 'https://os.example/f.srt' }), { status: 200 });
        return new Response('1\n00:00:01,000 --> 00:00:02,000\nHi', { status: 200 });
    };
    const text = await osSubtitleText(900001);
    assert.match(text, /Hi/);
    assert.equal(calls.length, 2); // download request + file fetch
    await osSubtitleText(900001);
    assert.equal(calls.length, 2); // second call served from cache
    await osSubtitleText(900002);
    assert.equal(calls.length, 4); // different id → fresh download
});

test('osSubtitleText surfaces API failures', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({ message: 'no quota' }), { status: 401 });
    await assert.rejects(() => osSubtitleText(900003), /download -> 401 no quota/);
});