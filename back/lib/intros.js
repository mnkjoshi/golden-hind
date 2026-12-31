// Skip-intro / skip-credits windows from theintrodb.org — the crowd-sourced
// database the Vidora player's skip button uses. Open, no auth. Pure, unit tested.

export function introsUrl(tmdbId, season, episode) {
    const q = new URLSearchParams({ tmdb_id: String(tmdbId) });
    if (season && episode) {
        q.set('type', 'tv');
        q.set('season', String(season));
        q.set('episode', String(episode));
    }
    return `https://api.theintrodb.org/v4/media?${q}`;
}

// The first intro + credits window of a title, in seconds: { start, end } or
// null. A null end runs to the end of the video; an intro with no known start
// counts as starting at 0. Credits without a known start pass through with
// start: null — the player only offers a skip once it knows when they begin.
export function parseIntros(payload) {
    const first = (arr) => (Array.isArray(arr) ? arr[0] : null);
    const win = (e, startAtZero) => {
        if (!e || (e.start_ms == null && e.end_ms == null)) return null;
        return {
            start: e.start_ms != null ? e.start_ms / 1000 : (startAtZero ? 0 : null),
            end: e.end_ms != null ? e.end_ms / 1000 : null,
        };
    };
    return { intro: win(first(payload?.intro), true), credits: win(first(payload?.credits), false) };
}