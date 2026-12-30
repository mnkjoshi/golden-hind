// Server 1 source: lmscript.xyz (pure, unit tested).
//
// Titles are addressed by slug: "<imdb digits>-<title slug>-<year>", e.g.
// "0903747-breaking-bad-2008" (tt0903747). The year sometimes differs by one
// between TMDB and this source, so the year either side is tried too. A miss
// is a 404, so guessing is cheap.

// Ordered slug guesses for a title: the exact year first, then a year either side.
export function lmscriptSlugGuesses(imdbId, titleSlug, year) {
    const digits = String(imdbId || '').replace(/^tt/, '');
    if (!digits || !titleSlug) return [];
    return [year, year - 1, year + 1].map(y => `${digits}-${titleSlug}-${y}`);
}

// Episode id for season/episode from a show's `episodes` list (from
// shows/view with expand=episodes). Null if the list doesn't have it.
export function lmscriptEpisodeId(episodes, season, episode) {
    const hit = (Array.isArray(episodes) ? episodes : [])
        .find(e => Number(e?.season) === Number(season) && Number(e?.episode) === Number(episode));
    return hit?.id != null ? String(hit.id) : null;
}

// Best stream from a `streams` object: 1080p, then 720p, then 480p. Null if none.
export function pickLmscriptStream(streams) {
    const s = streams || {};
    return s['1080p'] || s['720p'] || s['480p'] || null;
}
