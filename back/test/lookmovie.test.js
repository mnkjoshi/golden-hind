import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookmovieSlugGuesses, parseLookmovieSearch, pickLookmovieResult, extractLookmovieId, parseLookmovieLink } from '../lib/lookmovie.js';

test('lookmovieSlugGuesses tries with and without the IMDb number and the year', () => {
    assert.deepEqual(lookmovieSlugGuesses('1570728', 'crazy-stupid-love', 2011), [
        '1570728-crazy-stupid-love-2011', 'crazy-stupid-love-2011', 'crazy-stupid-love', '1570728-crazy-stupid-love',
    ]);
    assert.deepEqual(lookmovieSlugGuesses(null, 'x', 2000), ['x-2000', 'x']);
});

test('parseLookmovieSearch reads result links in order without repeats', () => {
    const html = '<a href="/movies/view/crazy-stupid-love-2011">a</a><a href="/movies/view/love-2015"></a><a href="/movies/view/crazy-stupid-love-2011"></a><a href="/shows/view/x-2000"></a>';
    assert.deepEqual(parseLookmovieSearch(html, 'movies'), ['crazy-stupid-love-2011', 'love-2015']);
});

test('pickLookmovieResult prefers the exact title and year, then a year either side', () => {
    assert.equal(pickLookmovieResult(['love-2015', 'crazy-stupid-love-2011'], 'crazy-stupid-love', 2011), 'crazy-stupid-love-2011');
    assert.equal(pickLookmovieResult(['123-crazy-stupid-love-2011'], 'crazy-stupid-love', 2011), '123-crazy-stupid-love-2011');
    assert.equal(pickLookmovieResult(['crazy-stupid-love-2012'], 'crazy-stupid-love', 2011), 'crazy-stupid-love-2012');
    assert.equal(pickLookmovieResult(['casablanca', 'casablanca-1999'], 'casablanca', 1942), 'casablanca');
    assert.equal(pickLookmovieResult(['casablanca-1941', 'casablanca'], 'casablanca', 1942), 'casablanca-1941');
    assert.equal(pickLookmovieResult(['stupid-2011'], 'crazy-stupid-love', 2011), null);
});

test('extractLookmovieId finds the id in page scripts', () => {
    assert.equal(extractLookmovieId('<script>window.movie_storage = { id_movie: 19234, title: "x" };</script>'), '19234');
    assert.equal(extractLookmovieId('<script>var x = "https://x/api/v1/episode/list?id=55";</script>'), '55');
    assert.equal(extractLookmovieId('<p>nothing</p>'), null);
});

test('parseLookmovieLink accepts only LookMovie pages of the right kind', () => {
    assert.deepEqual(parseLookmovieLink('https://www.lookmovie2.to/movies/view/crazy-stupid-love-2011', 'movie'),
        { contentPath: 'movies', slug: 'crazy-stupid-love-2011', url: 'https://www.lookmovie2.to/movies/view/crazy-stupid-love-2011' });
    assert.equal(parseLookmovieLink('https://lookmovie2.to/shows/view/x-2000/?ref=1', 'tv').slug, 'x-2000');
    assert.equal(parseLookmovieLink('https://www.lookmovie2.to/shows/view/x-2000', 'movie'), null);
    assert.equal(parseLookmovieLink('https://evil.example/movies/view/x', 'movie'), null);
    assert.equal(parseLookmovieLink('javascript:alert(1)', 'movie'), null);
});
