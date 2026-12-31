import { test } from 'node:test';
import assert from 'node:assert/strict';
import { natsukiSubsUrl, natsukiSubtitles, natsukiIsWrongShow, cdnContentUrl, cdnStreamUrl, needsVidoraHeaders } from '../lib/mbox.js';

test('natsukiSubsUrl uses season= and episode= for episodes', () => {
    assert.equal(natsukiSubsUrl(786892), 'https://natsuki.hls.lol/subs?tmdbId=786892');
    assert.equal(natsukiSubsUrl(94997, 1, 1), 'https://natsuki.hls.lol/subs?tmdbId=94997&season=1&episode=1');
});

test('natsukiSubtitles maps tracks and drops ones without a url or language', () => {
    const out = natsukiSubtitles({ subtitles: [
        { language: 'English', langCode: 'en', url: 'https://natsuki.hls.lol/s/1.srt' },
        { language: '', url: 'https://natsuki.hls.lol/s/2.srt' },
        { language: 'French' },
    ] });
    assert.deepEqual(out, [{ url: 'https://natsuki.hls.lol/s/1.srt', language: 'English', lang: 'en' }]);
    assert.deepEqual(natsukiSubtitles({}), []);
});

test('natsukiIsWrongShow flags mismatched self-reported imdb ids only', () => {
    // What natsuki actually returned for the 2026 Harry Potter series (tmdb
    // 224377): the Wizards of Baking special's episode id.
    const baking = { imdbId: 'tt33502285', title: 'Harry.Potter.Wizards.of.Baking.S01E01' };
    assert.equal(natsukiIsWrongShow(baking, 'tt13918446'), true);
    // A correct match: natsuki's id equals the episode's real one (BB pilot).
    assert.equal(natsukiIsWrongShow({ imdbId: 'tt0959621' }, 'tt0959621'), false);
    // Cannot verify → keep natsuki's tracks.
    assert.equal(natsukiIsWrongShow(baking, null), false);
    assert.equal(natsukiIsWrongShow(baking, undefined), false);
    assert.equal(natsukiIsWrongShow({ imdbId: '' }, 'tt1'), false);
    assert.equal(natsukiIsWrongShow(null, 'tt1'), false);
    assert.equal(natsukiIsWrongShow({}, 'tt1'), false);
});

test('cdnContentUrl builds movie and episode content URLs', () => {
    assert.equal(cdnContentUrl(786892), 'https://cdn.hls.lol/content/movie/786892');
    assert.equal(cdnContentUrl(94997, 1, 1), 'https://cdn.hls.lol/content/tv/94997/1/1');
});

test('cdnStreamUrl returns the HLS url only for a found, non-decoy HLS record', () => {
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', url: 'https://totallyacdn.fun/cdn/hls/1.m3u8?sign=x' }), 'https://totallyacdn.fun/cdn/hls/1.m3u8?sign=x');
    assert.equal(cdnStreamUrl({ found: false }), null);
    assert.equal(cdnStreamUrl({ found: true, type: 'mp4', url: 'https://x/y.mp4' }), null);
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', url: 'http://insecure/x.m3u8' }), null);
    assert.equal(cdnStreamUrl(null), null);
    // Decoy markers from unvalidated clients (code+ref, or the decoy host).
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', code: 4, ref: 'VWSG-X75G-KMSY-R4R', url: 'https://schooling.cfd/edge-1/hm-decoy/master.m3u8' }), null);
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', code: 7, ref: 'CTAN-Q0TJ-97MS-VK8', url: 'https://schooling.cfd/edge-1/x/master.m3u8' }), null);
});

test('needsVidoraHeaders matches the stream CDN and its audio host', () => {
    assert.equal(needsVidoraHeaders('https://totallyacdn.fun/cdn/hls/1.m3u8'), true);
    assert.equal(needsVidoraHeaders('https://a.totallyacdn.fun/x'), true);
    assert.equal(needsVidoraHeaders('https://schooling.cfd/edge-1/a/seg_v720_1.ts'), true);
    assert.equal(needsVidoraHeaders('https://totallyacdn.app/cdn/hls/1.m3u8'), true);
    assert.equal(needsVidoraHeaders('https://a.totallyacdn.app/x'), true);
    assert.equal(needsVidoraHeaders('https://evil-totallyacdn.app.example.com/x'), false);
    assert.equal(needsVidoraHeaders('https://evil-totallyacdn.fun.example.com/x'), false);
    assert.equal(needsVidoraHeaders('https://evil-schooling.cfd.example.com/x'), false);
    assert.equal(needsVidoraHeaders('https://srv310.aeroyce.cfd/x.m3u8'), false);
    assert.equal(needsVidoraHeaders('not a url'), false);
});