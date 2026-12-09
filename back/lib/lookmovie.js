// Finding a title's LookMovie page (pure, unit tested). LookMovie addresses
// pages as /movies/view/<slug> or /shows/view/<slug>, where the slug is
// sometimes "<imdb number>-<title>-<year>" and sometimes just
// "<title>-<year>", so a guess can miss and the site's search is the fallback.

// Ordered guesses for a title's page slug: with and without the IMDb number
// and the year (older titles often have one or neither).
export function lookmovieSlugGuesses(imdbNumber, titleSlug, year) {
    const out = [];
    if (imdbNumber) out.push(`${imdbNumber}-${titleSlug}-${year}`);
    out.push(`${titleSlug}-${year}`, titleSlug);
    if (imdbNumber) out.push(`${imdbNumber}-${titleSlug}`);
    return out;
}

// Page slugs from a LookMovie search results page, in order, de-duplicated.
export function parseLookmovieSearch(html, contentPath) {
    const re = new RegExp(`href="/${contentPath}/view/([A-Za-z0-9-]+)"`, 'g');
    const seen = new Set();
    const out = [];
    let m;
    while ((m = re.exec(String(html || ''))) !== null) {
        if (!seen.has(m[1])) { seen.add(m[1]); out.push(m[1]); }
    }
    return out;
}

// The search result that is this title, best match first: "<title>-<year>"
// (with or without an IMDb number in front), the title a year either side
// (TMDB and LookMovie sometimes disagree on release year), then the title
// with no year at all. Null if nothing fits.
export function pickLookmovieResult(slugs, titleSlug, year) {
    const strip = (s) => s.replace(/^\d+-/, '');
    const wanted = [`${titleSlug}-${year}`, `${titleSlug}-${year - 1}`, `${titleSlug}-${year + 1}`, titleSlug];
    for (const w of wanted) {
        const hit = slugs.find(s => strip(s) === w);
        if (hit) return hit;
    }
    return null;
}

// LookMovie's internal id from a title page. Patterns are ordered by
// specificity; ids can be as short as 2 digits.
const ID_PATTERNS = [
    /episode\/list\?id=(\d+)/,
    /manifest\?id=(\d+)/,
    /['"]id_show['"]\s*[=:]\s*['"]*(\d+)/,
    /['"]id_movie['"]\s*[=:]\s*['"]*(\d+)/,
    /"show"\s*:\s*\{[^}]*?"id"\s*:\s*(\d+)/,
    /"movie"\s*:\s*\{[^}]*?"id"\s*:\s*(\d+)/,
    /id_show\s*[=:]\s*(\d+)/,
    /id_movie\s*[=:]\s*(\d+)/,
    /(?:show|movie)_id\s*[=:]\s*['"]*(\d+)/,
    /"id"\s*:\s*(\d{2,})/,
];
export function extractLookmovieId(html) {
    const text = String(html || '');
    const scripts = [];
    const scriptRe = /<script(?:\s[^>]*)?>([^<]{20,})<\/script>/gi;
    let sm;
    while ((sm = scriptRe.exec(text)) !== null) scripts.push(sm[1]);
    for (const block of [...scripts, text]) {
        for (const re of ID_PATTERNS) {
            const m = block.match(re);
            if (m) return m[1];
        }
    }
    return null;
}

// A LookMovie page link someone pasted → its path, if it's a movie page for a
// movie or a show page for a show. Null otherwise.
export function parseLookmovieLink(url, mediaType) {
    const m = String(url || '').trim().match(/^https?:\/\/(?:www\.)?lookmovie2\.to\/(movies|shows)\/view\/([A-Za-z0-9-]+)\/?(?:[?#].*)?$/);
    if (!m) return null;
    if ((mediaType === 'tv') !== (m[1] === 'shows')) return null;
    return { contentPath: m[1], slug: m[2], url: `https://www.lookmovie2.to/${m[1]}/view/${m[2]}` };
}
