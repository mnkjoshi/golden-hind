// What the embedded players tell us through postMessage (pure, unit tested).
// Only Vidora (server 5) is known to report playback in this shape.
const ORIGINS = { 5: 'https://vidora.ac' };

// Servers that play in our own <video> player (built-in HLS), vs the iframes.
export const isBuiltIn = (n) => parseInt(n) === 1 || parseInt(n) === 2;

// Vidora's stream host plays a ~1 minute "error code" clip when a stream
// won't load. No real title is this short.
const ERROR_CLIP_MAX = 90;
export const isErrorClip = (duration) => duration > 0 && duration < ERROR_CLIP_MAX;

// Whether this server reports playback, so we can save and resume it.
export const reportsPlayback = (provider) => !!ORIGINS[parseInt(provider)];

// A message event → { event, time, duration }, or null when it isn't playback
// news from this server about what's on screen now (the previous episode's
// player can still get a last message in while it's being replaced).
export function parsePlayback({ origin, data }, { provider, tmdbId, season, episode }) {
    if (!origin || origin !== ORIGINS[parseInt(provider)] || data?.type !== 'PLAYER_EVENT') return null;
    const d = data.data || {};
    const differs = (theirs, ours) => theirs != null && ours != null && Number(theirs) !== Number(ours);
    if (differs(d.tmdbId, tmdbId) || differs(d.season, season) || differs(d.episode, episode)) return null;
    const time = Number(d.currentTime), duration = Number(d.duration);
    return {
        event: d.event,
        time: Number.isFinite(time) ? time : 0,
        duration: Number.isFinite(duration) ? duration : 0,
    };
}

// Where to start, in whole seconds: the furthest of this device's and the
// account's saved positions, or 0 when there's barely any progress or only
// the credits are left.
export function resumeAt(localPos, serverPos, duration) {
    const pos = Math.max(Number(localPos) || 0, Number(serverPos) || 0);
    if (pos <= 5 || (duration > 0 && pos / duration > 0.95)) return 0;
    return Math.floor(pos);
}
