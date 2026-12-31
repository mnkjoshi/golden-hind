// Server 2 sources: cdn.hls.lol (content records) and natsuki.hls.lol (subtitles).
// Pure, unit tested.
//
// stream.hls.lol's mbox used to serve direct MP4 qualities (the original
// Server 5); it now answers every title and quality with the same 30-minute
// 69kbps stub, so downloads remux the encrypted cdn.hls.lol HLS instead.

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

// Subtitle tracks from natsuki, in the shape curateSubtitles() reads.
export function natsukiSubtitles(payload) {
    return (Array.isArray(payload?.subtitles) ? payload.subtitles : [])
        .filter(s => s && s.url && s.language)
        .map(s => ({ url: s.url, language: s.language, lang: s.langCode || '' }));
}

// natsuki's TV lookup is fuzzy release-name matching: "Harry Potter S01E01"
// answered with the Wizards of Baking special, "Inception S01E01" with "100
// Days to Indy". The payload names what it matched (an episode-level imdb
// id); when that isn't the episode's real id, the tracks belong to another
// program. A missing id on either side means "cannot verify" → keep.
export function natsukiIsWrongShow(payload, expectedImdbId) {
    if (!expectedImdbId || !payload?.imdbId) return false;
    return String(payload.imdbId) !== String(expectedImdbId);
}

// Server 2 source: cdn.hls.lol's content record for a title → an HLS master URL.
export function cdnContentUrl(tmdbId, season, episode) {
    return season && episode
        ? `https://cdn.hls.lol/content/tv/${tmdbId}/${season}/${episode}`
        : `https://cdn.hls.lol/content/movie/${tmdbId}`;
}

// The HLS master URL from a content record, or null if the record isn't a
// playable HLS stream. Records carrying `code`/`ref`, or pointing at the
// hm-decoy host, are decoy answers to unvalidated clients — never play those.
export function cdnStreamUrl(record) {
    const u = record?.url;
    if (typeof u === 'string' && (record.code != null || u.includes('hm-decoy'))) return null;
    return record?.found === true && record.type === 'hls' && typeof u === 'string' && /^https:\/\//.test(u) ? u : null;
}

// The stream CDN (and the audio host some of its manifests reference) refuses
// requests without a vidora.ac referer — without them the master URL answers
// 200 with an HTML anti-bot page instead of a playlist.
// shortcut: hosts rotate (totallyacdn.fun → totallyacdn.app); when a title
// fails to play, check its master's host and add it here.
export function needsVidoraHeaders(url) {
    try {
        const host = new URL(url).hostname;
        return host === 'totallyacdn.fun' || host.endsWith('.totallyacdn.fun')
            || host === 'totallyacdn.app' || host.endsWith('.totallyacdn.app')
            || host === 'schooling.cfd';
    } catch {
        return false;
    }
}