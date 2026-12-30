// Server 5 source: stream.hls.lol (mbox) and natsuki.hls.lol (subtitles).
// Pure, unit tested.

// Query URL for a title's streams: movies take tmdbId + type; episodes add
// seasonId and episodeId.
export function mboxUrl(tmdbId, season, episode) {
    const q = new URLSearchParams({ tmdbId: String(tmdbId) });
    if (season && episode) {
        q.set('type', 'tv');
        q.set('seasonId', String(season));
        q.set('episodeId', String(episode));
    } else {
        q.set('type', 'movie');
    }
    return `https://stream.hls.lol/mbox?${q}`;
}

// Subtitle query URL. Episodes use season= and episode=, not the seasonId/episodeId
// the stream query uses.
export function natsukiSubsUrl(tmdbId, season, episode) {
    const q = new URLSearchParams({ tmdbId: String(tmdbId) });
    if (season && episode) {
        q.set('season', String(season));
        q.set('episode', String(episode));
    }
    return `https://natsuki.hls.lol/subs?${q}`;
}

// Playable qualities from an mbox response's tracks: original-language MP4s
// only (dubs would need audio switching the player doesn't have), best first,
// one per quality.
export function mboxSources(tracks) {
    const seen = new Set();
    return (Array.isArray(tracks) ? tracks : [])
        .filter(t => t && t.mode === 'original' && t.kind === 'mp4' && t.url && /^\d+p$/.test(t.quality || ''))
        .sort((a, b) => parseInt(b.quality, 10) - parseInt(a.quality, 10))
        .filter(t => (seen.has(t.quality) ? false : seen.add(t.quality)))
        .map(t => ({ quality: t.quality, url: t.url }));
}

// Subtitle tracks from natsuki, in the shape curateSubtitles() reads.
export function natsukiSubtitles(payload) {
    return (Array.isArray(payload?.subtitles) ? payload.subtitles : [])
        .filter(s => s && s.url && s.language)
        .map(s => ({ url: s.url, language: s.language, lang: s.langCode || '' }));
}

// Server 5 source: cdn.hls.lol's content record for a title → an HLS master URL.
export function cdnContentUrl(tmdbId, season, episode) {
    return season && episode
        ? `https://cdn.hls.lol/content/tv/${tmdbId}/${season}/${episode}`
        : `https://cdn.hls.lol/content/movie/${tmdbId}`;
}

// The HLS master URL from a content record, or null if the record isn't a playable HLS stream.
export function cdnStreamUrl(record) {
    const u = record?.url;
    return record?.found === true && record.type === 'hls' && typeof u === 'string' && /^https:\/\//.test(u) ? u : null;
}

// The stream CDN refuses requests without a vidora.ac referer.
export function needsVidoraHeaders(url) {
    try {
        const host = new URL(url).hostname;
        return host === 'totallyacdn.fun' || host.endsWith('.totallyacdn.fun');
    } catch {
        return false;
    }
}
