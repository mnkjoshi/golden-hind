import { describe, it, expect } from 'vitest';
import { parsePlayback, resumeAt, isErrorClip, reportsPlayback, isBuiltIn } from '../src/utils/embed.js';

const now = { provider: 5, tmdbId: '99', season: '2', episode: 3 };
const msg = (data, origin = 'https://vidora.ac') => ({ origin, data: { type: 'PLAYER_EVENT', data: { event: 'timeupdate', currentTime: 30, duration: 3000, tmdbId: 99, season: 2, episode: 3, ...data } } });

describe('parsePlayback', () => {
    it('reads playback from the server in use', () => {
        expect(parsePlayback(msg(), now)).toEqual({ event: 'timeupdate', time: 30, duration: 3000 });
    });
    it('accepts movies, which have no season or episode', () => {
        expect(parsePlayback(msg({ season: undefined, episode: undefined }), { provider: 5, tmdbId: '99' })).not.toBeNull();
    });
    it('ignores other sites, other servers and other message types', () => {
        expect(parsePlayback(msg({}, 'https://evil.example'), now)).toBeNull();
        expect(parsePlayback(msg(), { ...now, provider: 3 })).toBeNull();
        expect(parsePlayback({ origin: undefined, data: msg().data }, { ...now, provider: 3 })).toBeNull();
        expect(parsePlayback({ origin: 'https://vidora.ac', data: { type: 'MEDIA_DATA', data: {} } }, now)).toBeNull();
        expect(parsePlayback({ origin: 'https://vidora.ac', data: null }, now)).toBeNull();
    });
    it('ignores a late message from another episode or title', () => {
        expect(parsePlayback(msg({ episode: 2 }), now)).toBeNull();
        expect(parsePlayback(msg({ tmdbId: 5 }), now)).toBeNull();
    });
});

describe('resumeAt', () => {
    it('takes the furthest saved position, in whole seconds', () => {
        expect(resumeAt('120.7', 300.9, 3000)).toBe(300);
        expect(resumeAt('400.2', 300, 3000)).toBe(400);
        expect(resumeAt(null, 0, 0)).toBe(0);
    });
    it('starts over when barely started or already in the credits', () => {
        expect(resumeAt('4', 0, 0)).toBe(0);
        expect(resumeAt(null, 2900, 3000)).toBe(0);
    });
});

it('spots the error clip, not real videos or unknown lengths', () => {
    expect(isErrorClip(64.08)).toBe(true);
    expect(isErrorClip(420)).toBe(false);
    expect(isErrorClip(0)).toBe(false);
    expect(reportsPlayback('5')).toBe(true);
    expect(reportsPlayback(3)).toBe(false);
});

it('knows the built-in servers are 1 and 2', () => {
    expect(isBuiltIn(1)).toBe(true);
    expect(isBuiltIn('2')).toBe(true);
    expect(isBuiltIn(3)).toBe(false);
    expect(isBuiltIn('5')).toBe(false);
});