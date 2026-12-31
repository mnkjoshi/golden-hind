// OpenSubtitles.com REST API — extra subtitle source for the built-in players.
// Search needs only the app's Api-Key (free account at opensubtitles.com, set
// as OPENSUBTITLES_API_KEY); the docs warn downloads want Api-Key *and* a user
// Bearer token, so OPENSUBTITLES_USER/PASS (optional) log in for one. Download
// links expire after 3 h and count against the account quota, so fetched text
// is cached in memory. Without an API key every call is a no-op and playback
// keeps using natsuki's tracks alone.
const OS_API = 'https://api.opensubtitles.com/api/v1';
const OS_UA = 'GoldenHind v1.0';

const osHeaders = () => ({
    'Api-Key': process.env.OPENSUBTITLES_API_KEY || '',
    'Content-Type': 'application/json',
    'User-Agent': OS_UA,
});

// TV episodes are found by the series' tmdb id + season/episode, movies by
// their own tmdb id (docs: ids beat text queries). Best-downloaded first.
export function osSearchParams({ tmdbId, mediaType, season, episode }) {
    const q = new URLSearchParams();
    if (mediaType === 'tv') {
        q.set('parent_tmdb_id', String(tmdbId));
        q.set('season_number', String(season || 1));
        q.set('episode_number', String(episode || 1));
    } else {
        q.set('tmdb_id', String(tmdbId));
        q.set('type', 'movie');
    }
    q.set('order_by', 'download_count');
    q.set('order_direction', 'desc');
    return q.toString();
}

// Search payload → the { file, language } shape curateSubtitles() reads. The
// file points at our own /os-subs/<fileId> route, never at OS itself.
export function osTracks(payload, base) {
    const out = [];
    for (const item of Array.isArray(payload?.data) ? payload.data : []) {
        const a = item?.attributes;
        const fileId = a?.files?.[0]?.file_id;
        if (fileId && a?.language) out.push({ file: `${base}/os-subs/${fileId}`, language: a.language });
    }
    return out;
}

export async function osSearchTracks({ tmdbId, mediaType, season, episode, base }) {
    if (!process.env.OPENSUBTITLES_API_KEY) return [];
    const r = await fetch(`${OS_API}/subtitles?${osSearchParams({ tmdbId, mediaType, season, episode })}`, {
        headers: osHeaders(),
        signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`search -> ${r.status}`);
    return osTracks(await r.json(), base);
}

let bearer = null;
async function osBearer() {
    const { OPENSUBTITLES_USER: u, OPENSUBTITLES_PASS: p } = process.env;
    if (!u || !p) return null;
    if (bearer) return bearer;
    const r = await fetch(`${OS_API}/login`, {
        method: 'POST', headers: osHeaders(),
        body: JSON.stringify({ username: u, password: p }),
        signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw new Error(`login -> ${r.status} ${j.message || ''}`.trim());
    bearer = j.token;
    return bearer;
}

// Subtitle file text (srt), cached per file_id: the OS link expires, the
// content doesn't change.
const cache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 100;

export async function osSubtitleText(fileId) {
    const key = String(fileId);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.text;
    const dl = await fetch(`${OS_API}/download`, {
        method: 'POST',
        headers: { ...osHeaders(), ...((await osBearer()) ? { Authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify({ file_id: Number(key), sub_format: 'srt' }),
        signal: AbortSignal.timeout(15000),
    });
    const body = await dl.json().catch(() => ({}));
    if (!dl.ok || !body.link) throw new Error(`download -> ${dl.status} ${body.message || ''}`.trim());
    const text = await (await fetch(body.link, { signal: AbortSignal.timeout(20000) })).text();
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { text, at: Date.now() });
    return text;
}