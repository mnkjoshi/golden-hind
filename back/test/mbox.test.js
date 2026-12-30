import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mboxUrl, natsukiSubsUrl, mboxSources, natsukiSubtitles, cdnContentUrl, cdnStreamUrl, needsVidoraHeaders } from '../lib/mbox.js';

test('mboxUrl builds movie and episode queries', () => {
    assert.equal(mboxUrl(786892), 'https://stream.hls.lol/mbox?tmdbId=786892&type=movie');
    assert.equal(mboxUrl(94997, 1, 1), 'https://stream.hls.lol/mbox?tmdbId=94997&type=tv&seasonId=1&episodeId=1');
});

test('natsukiSubsUrl uses season= and episode= for episodes', () => {
    assert.equal(natsukiSubsUrl(786892), 'https://natsuki.hls.lol/subs?tmdbId=786892');
    assert.equal(natsukiSubsUrl(94997, 1, 1), 'https://natsuki.hls.lol/subs?tmdbId=94997&season=1&episode=1');
});

test('mboxSources keeps original MP4s, best quality first, one per quality', () => {
    const tracks = [
        { url: 'a360', kind: 'mp4', quality: '360p', mode: 'original' },
        { url: 'a1080', kind: 'mp4', quality: '1080p', mode: 'original' },
        { url: 'dub1080', kind: 'mp4', quality: '1080p', mode: 'dub', lang: 'Hindi' },
        { url: 'a480', kind: 'mp4', quality: '480p', mode: 'original' },
        { url: 'a1080b', kind: 'mp4', quality: '1080p', mode: 'original' },
        { url: 'hls', kind: 'm3u8', quality: '720p', mode: 'original' },
    ];
    assert.deepEqual(mboxSources(tracks), [
        { quality: '1080p', url: 'a1080' },
        { quality: '480p', url: 'a480' },
        { quality: '360p', url: 'a360' },
    ]);
    assert.deepEqual(mboxSources(undefined), []);
});

test('natsukiSubtitles maps tracks and drops ones without a url or language', () => {
    const out = natsukiSubtitles({ subtitles: [
        { language: 'English', langCode: 'en', url: 'https://natsuki.hls.lol/s/1.srt' },
        { language: '', url: 'https://natsuki.hls.lol/s/2.srt' },
        { language: 'French', langCode: 'fr' },
    ] });
    assert.deepEqual(out, [{ url: 'https://natsuki.hls.lol/s/1.srt', language: 'English', lang: 'en' }]);
    assert.deepEqual(natsukiSubtitles({}), []);
});

test('cdnContentUrl builds movie and episode content URLs', () => {
    assert.equal(cdnContentUrl(786892), 'https://cdn.hls.lol/content/movie/786892');
    assert.equal(cdnContentUrl(94997, 1, 1), 'https://cdn.hls.lol/content/tv/94997/1/1');
});

test('cdnStreamUrl returns the HLS url only for a found HLS record', () => {
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', url: 'https://totallyacdn.fun/cdn/hls/1.m3u8?sign=x' }), 'https://totallyacdn.fun/cdn/hls/1.m3u8?sign=x');
    assert.equal(cdnStreamUrl({ found: false }), null);
    assert.equal(cdnStreamUrl({ found: true, type: 'mp4', url: 'https://x/y.mp4' }), null);
    assert.equal(cdnStreamUrl({ found: true, type: 'hls', url: 'http://insecure/x.m3u8' }), null);
    assert.equal(cdnStreamUrl(null), null);
});

test('needsVidoraHeaders matches the stream CDN host only', () => {
    assert.equal(needsVidoraHeaders('https://totallyacdn.fun/cdn/hls/1.m3u8'), true);
    assert.equal(needsVidoraHeaders('https://a.totallyacdn.fun/x'), true);
    assert.equal(needsVidoraHeaders('https://evil-totallyacdn.fun.example.com/x'), false);
    assert.equal(needsVidoraHeaders('https://srv310.aeroyce.cfd/x.m3u8'), false);
    assert.equal(needsVidoraHeaders('not a url'), false);
});
