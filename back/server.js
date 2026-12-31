import express from 'express';
import { MailerSend, EmailParams, Sender, Recipient } from "mailersend";
import dotenv from 'dotenv'

import cors from 'cors'
import admin from "firebase-admin";
import Search from "./endpoints/search.js"
import axios from 'axios';
import archiver from 'archiver';
import * as cheerio from 'cheerio';
import { create as createYtDlp } from 'yt-dlp-exec';
import { Innertube, Log as YoutubeiLog } from 'youtubei.js';
const ytDlpExec = createYtDlp('/usr/local/bin/yt-dlp');
import ytdl from '@distube/ytdl-core';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { pipeline as streamPipeline } from 'stream/promises';
const execFileAsync = promisify(execFile);

// Pure helpers extracted for unit testing (see back/lib + back/test).
import { slugify, rewriteHlsManifest, hlsLanguageCode } from './lib/hls.js';
import { normalizeToVtt, curateSubtitles, subtitlesKey, absolutizeSubtitles } from './lib/subtitles.js';
import { generateToken as GenerateToken, generatePartyCode } from './lib/codes.js';
import { detectShowChanges, collectShowFollowers } from './lib/notifications.js';
import { isValidDeviceId, sanitizeDeviceName, sanitizeCommand, sanitizeState, deviceSummary, collectStaleDevices } from './lib/remote.js';
import { recSourceIds, recSourceKey, recCacheIsFresh, parseCachedRecItems } from './lib/recs.js';
import { aggregateWatchSessions, genreBreakdown, GENRE_NAMES } from './lib/stats.js';
import { buildWatchedUpdate, watchedKeyFromPosition } from './lib/watched.js';
import { nextUpEpisode, showStructure, seasonProgress } from './lib/nextUp.js';
import { cleanLyricsQuery, pickLyrics } from './lib/lyrics.js';
import { mapMusicSongs, mapVideos } from './lib/ytSearch.js';
import { ytDlpAssetName, classifyYtError, YT_ERROR_ADVICE } from './lib/ytHealth.js';
import { filterAnalytics } from './lib/adminAnalytics.js';
import { lmscriptSlugGuesses, lmscriptEpisodeId, pickLmscriptStream } from './lib/lmscript.js';
import { natsukiSubsUrl, natsukiSubtitles, natsukiIsWrongShow, cdnContentUrl, cdnStreamUrl, needsVidoraHeaders } from './lib/mbox.js';
import { osSearchTracks, osSubtitleText } from './lib/opensubtitles.js';
import { azHeaders } from './lib/vidora.js';
import { introsUrl, parseIntros } from './lib/intros.js';
import { cleanEpisode, cleanSeason } from './lib/text.js';
import { videoCacheKey, videoFileName, isExpiredVideo } from './lib/video.js';
import { parseAvatarDataUrl, avatarFileName, sniffImageType } from './lib/avatar.js';
import { emailKey, emailFromKey, isValidUsername, isValidEmail } from './lib/accounts.js';
import { buildReviewArchiveUpdate } from './lib/reviews.js';
import { sanitizeListenReport, aggregateListening, listeningHistory } from './lib/listening.js';
import { errorSignature, registerAlertMessage, alertsSince } from './lib/alerts.js';
import { isMusicPowerUser, musicPowerUserReason, pickMusicSeeds, buildMusicRecPrompt, parseMusicRecResponse, songKey, musicRecsNeedRefresh } from './lib/musicRecs.js';
import { sanitizeSearchQuery, parseYtSearchOutput, artistFromOembedAuthor, rankYouTubeResults, mergeSearchResults, filterRelevantSongs, buildTrackTags, coverCandidates, buildMp3FfmpegArgs, buildMp3EncodeArgs, playlistRemovalUpdate, sanitizeLibrarySong, zipEntryNames, sanitizePlayerUpdate, sanitizePlaylistName, sanitizePlaylistSongs, isValidPlaylistId } from './lib/music.js';

//https://dashboard.render.com/web/srv-crcllkqj1k6c73coiv10/events
//https://console.firebase.google.com/u/0/project/the-golden-hind/database/the-golden-hind-default-rtdb/data/~2F


const app = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true}));



app.use(cors({
  origin: [
    "https://the-golden-hind.web.app",
    "http://localhost:5173",
    "https://ghind.tech",
    "http://ghind.tech",
    "https://ghb.mnkjoshi.ca",
    "https://gh.mnkjoshi.ca",
  ],
  credentials: true,
  exposedHeaders: ['X-Title'],
}));

app.options("*", cors());


dotenv.config();

const adminCert = JSON.parse(process.env.GOOGLE_CREDENTIALS);
const firebaseConfig = {
    credential: admin.credential.cert(adminCert),
    databaseURL: "https://the-golden-hind-default-rtdb.firebaseio.com/",
};




const firebaseApp = admin.initializeApp(firebaseConfig)



const mailerSend = new MailerSend({ apiKey: process.env.MAILERSEND_API_KEY });
// Sender domain must be verified in MailerSend — mnkjoshi.ca needs DNS
// records added there before verification emails will deliver again
// (goldenhind.tech was dropped along with the old box).
const verifyEmailSender = new Sender("verify@mnkjoshi.ca", "Francis Drake");

app.get('/', (request, response) => {
    response.status(200);
    response.send("Yarrr! Ahoy there, matey!");
});

app.post('/debug/subtitle-trace', (request, response) => {
    const body = request.body || {};
    console.log('[subtitle-trace]', JSON.stringify({
        at: new Date().toISOString(),
        event: body.event,
        id: body.id,
        user: body.user,
        currentTime: body.currentTime,
        duration: body.duration,
        presentationMode: body.presentationMode,
        tracks: body.tracks,
        detail: body.detail,
    }));
    response.status(204).end();
});

app.get('/book-search', async (request, response) => {
    const query = request.query.q || 'red rising';
    
    try {
        // Use libgen.li which is currently working
        const searchUrl = `https://libgen.li/index.php?req=${encodeURIComponent(query)}&columns[]=t&columns[]=a&columns[]=s&columns[]=y&columns[]=p&columns[]=i&objects[]=f&objects[]=e&objects[]=s&objects[]=a&topics[]=l&topics[]=c&res=25&filesuns=all`;
        
        console.log(`Searching LibGen for: "${query}"`);
        
        const { data } = await axios.get(searchUrl, {
            timeout: 15000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'text/html'
            }
        });
        
        // Parse HTML with cheerio
        const $ = cheerio.load(data);
        const results = [];
        
        // Try different selectors
        let rows = $('table.catalog tbody tr');
        if (rows.length === 0) {
            rows = $('table tbody tr');
        }
        if (rows.length === 0) {
            rows = $('table tr');
        }
        
        // LibGen table structure - find all book rows
        rows.each((i, row) => {
            try {
                const $row = $(row);
                const cells = $row.find('td');
                
                // Only process rows with 9 cells (actual book entries)
                if (cells.length === 9) {
                    // Extract data from the 9 cells
                    // Typical order: Author, Title, Publisher, Year, Pages, Language, Size, Extension, Download
                    const author = cells.eq(0).text().trim();
                    const title = cells.eq(1).find('a').first().text().trim() || cells.eq(1).text().trim();
                    const publisher = cells.eq(2).text().trim();
                    const year = cells.eq(3).text().trim();
                    const pages = cells.eq(4).text().trim();
                    const language = cells.eq(5).text().trim();
                    const size = cells.eq(6).text().trim();
                    const extension = cells.eq(7).text().trim();
                    
                    // Get download link from last cell
                    const downloadLink = cells.eq(8).find('a').attr('href');
                    
                    if (title) {
                        results.push({
                            title,
                            author,
                            publisher,
                            year,
                            pages,
                            language,
                            size,
                            extension,
                            downloadLink: downloadLink ? (downloadLink.startsWith('http') ? downloadLink : `https://libgen.li${downloadLink}`) : null
                        });
                    }
                }
            } catch (err) {
                console.error('Error parsing row:', err.message);
            }
        });
        
        console.log(`Found ${results.length} results`);
        
        response.status(200).json({
            success: true,
            count: results.length,
            results: results,
            source: 'LibGen'
        });
        
    } catch (err) {
        console.error('LibGen error:', err.message);
        logError('anonymous', '/book-search', err).catch(() => {});
        response.status(500).json({
            success: false,
            error: err.message
        });
    }
});

// Cheap session check for pages that only need to know the token is valid
// (Authenticate hits an in-memory cache, unlike /home-mini's TMDB lookups).
app.post('/session', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (await Authenticate(user, token)) return response.status(200).send("OK");
    response.status(202).send("UDE");
});

app.post('/login', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { username, password } = request.body
    try {
        const authenticated = await AttemptAuth(username, password);
        if (authenticated) {
            const token = await FetchUserToken(request.body.username);
            if (token.substr(0, 11) == "validation=") {
                await OfferVerify(username, token)
                response.status(202);
                response.send("UNV") // User needs to verify
            } else if (token) {
                response.status(200);
                response.send({ username,  token });
            } else {
                response.status(202);
                response.send("UNV");
            }
        } else {
            response.status(202);
            response.send("ILD"); //Incorrect login details
        }
    } catch(error) {
        logError(username || 'unknown', '/login', error).catch(() => {});
        response.status(202);
        response.send(error.message); //Unknown error
    }
});

app.post('/register', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { username, password, email } = request.body
    // Every attempt (and how it went) pops up for the admin.
    const reply = (code) => {
        adminAlert('signup', String(username || ''), registerAlertMessage(username, email, code)).catch(() => {});
        response.status(202);
        response.send(code);
    };

    if (!isValidUsername(username)) return reply("IUN"); //Invalid username
    if (!isValidEmail(email)) return reply("IE"); //Invalid email

    try { //Check if username is taken!
        const Existence = await CheckUser(username, email);
        if (Existence === 1) return reply("UNT"); //Username is taken
        if (Existence === 2) return reply("ET"); //Email is taken
    } catch(error) {
        return reply(error.message);
    }

    try { //Try registering the user!
        await Register(username, password, email)
    } catch (error) {
        return reply(error.message);
    }
    reply("UCS") //User created successfully
});

app.post('/verify', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { token } = request.body
    const db = admin.database();
    const newToken = GenerateToken();
    
    const snapshot = await db.ref(`vlist/${token}/user`).once('value');
    if (snapshot.exists()) {
        db.ref(`vlist/${token}`).set({ user: null })
        db.ref(`users/${snapshot.val()}`).update({ token: newToken })

        response.status(200);
        response.send("UVS"); //User verified successfully
    } else {
        response.status(202);
        response.send("UKE"); //Unknown error occurred
    }
});

app.post('/search', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { query } = request.body;
    Search(query).then((Data) => {
        response.status(200);
        response.send(Data);
    })
});

// Mini endpoint - returns last 10 items quickly for initial page load
app.post('/home-mini', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const [favourites, continues, watchlist] = await Promise.all([
            db.ref(`users/${user}/favourites`).once('value'),
            db.ref(`users/${user}/continues`).once('value'),
            db.ref(`users/${user}/watchlist`).once('value'),
        ]);
        let favArray = JSON.parse(favourites.val())
        let conArray = JSON.parse(continues.val())

        // Get only last 10 items for quick initial load
        const favMini = favArray.slice(-10).reverse();
        const conMini = conArray.slice(-10).reverse();

        const favData = await Promise.all(favMini.map(item => GetInfo(item)));
        const conData = await Promise.all(conMini.map(item => GetInfo(item)));
        response.status(200);
        response.json({
            favourites: favourites.val(),
            continues: continues.val(),
            watchlist: watchlist.val() || '[]',
            favouritesData: favData,
            continuesData: conData
        });
    } else {
        response.status(202);
        response.send("UDE");
    }
});

// Full favourites endpoint
app.post('/home-favourites', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const favourites = await db.ref(`users/${user}/favourites`).once('value');
        let favArray = JSON.parse(favourites.val())

        const favData = await Promise.all(favArray.map(item => GetInfo(item)));

        response.status(200);
        response.json({ 
            favourites: favourites.val(), 
            favouritesData: favData 
        });
    } else {
        response.status(202);
        response.send("UDE");
    }
});

// Full continues endpoint
app.post('/home-continues', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body
    const db = admin.database();
    
    if (await Authenticate(user, token)) {
        const continues = await db.ref(`users/${user}/continues`).once('value');
        let conArray = JSON.parse(continues.val())

        const conData = await Promise.all(conArray.map(item => GetInfo(item)));

        response.status(200);
        response.json({ 
            continues: continues.val(), 
            continuesData: conData 
        });
    } else {
        response.status(202);
        response.send("UDE");
    }
});

// Trailer endpoint — returns a YouTube trailer key for a given TMDB id
app.post('/home-trailer', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, tmdbId, mediaType } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const cacheKey = `${mediaType}-${tmdbId}`;
        if (trailerCache.has(cacheKey)) return response.status(200).json(trailerCache.get(cacheKey));
        const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/videos?api_key=${process.env.TMDB_Credentials}`;
        const res = await axios.get(url);
        const videos = res.data.results || [];
        const trailer = videos.find(v => v.site === 'YouTube' && v.type === 'Trailer')
                     || videos.find(v => v.site === 'YouTube' && v.type === 'Teaser')
                     || videos.find(v => v.site === 'YouTube');
        const result = { key: trailer?.key || null };
        trailerCache.set(cacheKey, result);
        response.status(200).json(result);
    } catch (error) {
        logError(user, '/home-trailer', error).catch(() => {});
        response.status(200).json({ key: null });
    }
});

// Trending endpoint
app.post('/home-trending', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body

    if (await Authenticate(user, token)) {
        try {
            const Trending = await axios({
                method: 'get',
                url: 'https://api.themoviedb.org/3/trending/all/week?api_key=' + process.env.TMDB_Credentials,
            });

            const top5 = (Trending.data.results || []).slice(0, 5);
            const enriched = await Promise.all(top5.map(async item => {
                const mediaType = item.media_type === 'movie' ? 'movie' : 'tv';
                const logo_path = await getTMDBLogo(mediaType, item.id).catch(() => null);
                return { ...item, logo_path };
            }));
            const trendingData = { ...Trending.data, results: [...enriched, ...(Trending.data.results || []).slice(5)] };

            response.status(200);
            response.json({ trendingData });
        } catch(error) {
            logError(user, '/home-trending', error).catch(() => {});
            console.log(error);
            response.status(202);
            response.send("UKE");
        }
    } else {
        response.status(202);
        response.send("UNV");
    }
});

const tmdbCache = new Map();
const logoCache = new Map();
const trailerCache = new Map();
const detailCache = new Map();
const seasonCache = new Map();
const similarCache = new Map();

async function getTMDBLogo(mediaType, id) {
    const key = `${mediaType}-${id}`;
    if (logoCache.has(key)) return logoCache.get(key);
    try {
        // Fetch all logos without language restriction — TMDB tagging is inconsistent
        const url = `https://api.themoviedb.org/3/${mediaType}/${id}/images?api_key=${process.env.TMDB_Credentials}`;
        const res = await axios.get(url);
        const logos = res.data.logos || [];
        // Prefer English, then null-language, then highest-voted anything
        const sorted = [
            ...logos.filter(l => l.iso_639_1 === 'en').sort((a, b) => b.vote_average - a.vote_average),
            ...logos.filter(l => l.iso_639_1 == null).sort((a, b) => b.vote_average - a.vote_average),
            ...logos.filter(l => l.iso_639_1 !== 'en' && l.iso_639_1 != null).sort((a, b) => b.vote_average - a.vote_average),
        ];
        const path = sorted[0]?.file_path || null;
        logoCache.set(key, path);
        return path;
    } catch {
        return null;
    }
}

async function GetInfo(ID) {
    if (tmdbCache.has(ID)) {
        return tmdbCache.get(ID);
    } else {
        const data = await TMDBFetch(ID);
        if (data) {tmdbCache.set(ID, data);}
        
        return data;
    }
}

async function TMDBFetch(ID) {
    const Key = ID.slice(1, 100000)
    const Link = (ID.slice(0, 1) == "t" ? 'https://api.themoviedb.org/3/tv/' + Key + '?api_key=' + process.env.TMDB_Credentials: 'https://api.themoviedb.org/3/movie/' + Key + '?api_key=' + process.env.TMDB_Credentials)
    try {
        const apiResponse = await axios({
            method: 'get',
            url: Link,
        });
        
        // Return only essential fields to reduce payload size
        const data = apiResponse.data;
        return {
            id: data.id,
            name: data.name || data.title,
            title: data.title || data.name,
            poster_path: data.poster_path,
            backdrop_path: data.backdrop_path,
            vote_average: data.vote_average,
            number_of_episodes: data.number_of_episodes,
            media_type: ID.slice(0, 1) == "t" ? "tv" : "movie",
            release_date: data.release_date,
            first_air_date: data.first_air_date,
            original_language: data.original_language,
            overview: data.overview,
            genre_ids: data.genres ? data.genres.map(g => g.id) : data.genre_ids || [],
            popularity: data.popularity
        };
    } catch(error) {
        console.log(error)
        return null;
    }
}

app.post('/similar', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, ID} = request.body

    if (await Authenticate(user, token)) {
        try {
            if (similarCache.has(ID)) return response.status(200).send(JSON.stringify(similarCache.get(ID)));
            const Key = ID.slice(1, 100000)
            const Link = (ID.slice(0, 1) == "t" ? 'https://api.themoviedb.org/3/tv/' + Key + '/similar?api_key=' + process.env.TMDB_Credentials : 'https://api.themoviedb.org/3/movie/' + Key + '/similar?api_key=' + process.env.TMDB_Credentials)

            const apiResponse = await axios({
                method: 'get',
                url: Link,
            });
            const results = apiResponse.data.results.slice(0,4);
            similarCache.set(ID, results);
            response.status(200)
            response.send(JSON.stringify(results))
        } catch(error) {
            logError(user, '/similar', error).catch(() => {});
            console.log(error)
            response.status(202)
            response.send("UKE")
        }
    } else {
        response.status(202)
        response.send("UNV")
    }
});

app.post('/eretrieve', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, series, season, episode } = request.body

    if (await Authenticate(user, token)) {
        try {
            const apiResponse = await axios({
                method: 'get',
                url: `https://api.themoviedb.org/3/tv/${series}/season/${season}/episode/${episode}?api_key=${process.env.TMDB_Credentials}`,
            });
    
            response.status(200)
            response.send(JSON.stringify(cleanEpisode(apiResponse.data)))
        } catch(error) {
            logError(user, '/eretrieve', error).catch(() => {});
            console.log(error)
            response.status(202)
            response.send("UKE")
        }
    } else {
        response.status(202)
        response.send("UNV")
    }
});

app.post('/mretrieve', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, movie } = request.body

    if (await Authenticate(user, token)) {
        try {
            if (tmdbCache.has('m' + movie)) return response.status(200).send(JSON.stringify(tmdbCache.get('m' + movie)));
            const apiResponse = await axios({
                method: 'get',
                url: 'https://api.themoviedb.org/3/movie/' + movie + '?api_key=' + process.env.TMDB_Credentials,
            });
            tmdbCache.set('m' + movie, apiResponse.data);
            response.status(200)
            response.send(JSON.stringify(apiResponse.data))
        } catch(error) {
            logError(user, '/mretrieve', error).catch(() => {});
            response.status(202)
            response.send("UKE")
        }
    } else {
        response.status(202)
        response.send("UNV")
    }

});

app.post('/sretrieve', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, series } = request.body

    if (await Authenticate(user, token)) {
        try {
            if (tmdbCache.has('t' + series)) return response.status(200).send(JSON.stringify(tmdbCache.get('t' + series)));
            const apiResponse = await axios({
                method: 'get',
                url: 'https://api.themoviedb.org/3/tv/' + series + '?api_key=' + process.env.TMDB_Credentials,
            });
            tmdbCache.set('t' + series, apiResponse.data);
            response.status(200)
            response.send(JSON.stringify(apiResponse.data))
        } catch(error) {
            logError(user, '/sretrieve', error).catch(() => {});
            response.status(202)
            response.send("UKE")
        }
    } else {
        response.status(202)
        response.send("UNV")
    }

});

app.post('/detail', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, tmdbId, mediaType } = request.body;
    if (await Authenticate(user, token)) {
        try {
            const cacheKey = `${mediaType}-${tmdbId}`;
            if (detailCache.has(cacheKey)) return response.status(200).json(detailCache.get(cacheKey));
            const append = mediaType === 'movie' ? 'credits,release_dates,images' : 'credits,content_ratings,images';
            const url = mediaType === 'movie'
                ? `https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${process.env.TMDB_Credentials}&append_to_response=${append}&include_image_language=en,null`
                : `https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${process.env.TMDB_Credentials}&append_to_response=${append}&include_image_language=en,null`;
            const apiResponse = await axios.get(url);
            detailCache.set(cacheKey, apiResponse.data);
            response.status(200).json(apiResponse.data);
        } catch (error) {
            console.log(error);
            response.status(202).send("UKE");
        }
    } else {
        response.status(202).send("UNV");
    }
});

app.post('/season', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, seriesId, seasonNumber } = request.body;
    if (await Authenticate(user, token)) {
        try {
            const cacheKey = `${seriesId}-S${seasonNumber}`;
            if (seasonCache.has(cacheKey)) return response.status(200).json(seasonCache.get(cacheKey));
            const url = `https://api.themoviedb.org/3/tv/${seriesId}/season/${seasonNumber}?api_key=${process.env.TMDB_Credentials}`;
            const apiResponse = await axios.get(url);
            const season = cleanSeason(apiResponse.data);
            seasonCache.set(cacheKey, season);
            response.status(200).json(season);
        } catch (error) {
            console.log(error);
            response.status(202).send("UKE");
        }
    } else {
        response.status(202).send("UNV");
    }
});

// Person details + filmography for /person/:id route
const personCache = new Map();
app.post('/person', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, personId } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        if (personCache.has(personId)) return response.status(200).json(personCache.get(personId));
        const url = `https://api.themoviedb.org/3/person/${personId}?api_key=${process.env.TMDB_Credentials}&append_to_response=combined_credits,external_ids`;
        const apiResponse = await axios.get(url);
        personCache.set(personId, apiResponse.data);
        response.status(200).json(apiResponse.data);
    } catch (error) {
        logError(user, '/person', error).catch(() => {});
        response.status(202).send("UKE");
    }
});

// Collection details for /collection/:id route
const collectionCache = new Map();
app.post('/collection', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, collectionId } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        if (collectionCache.has(collectionId)) return response.status(200).json(collectionCache.get(collectionId));
        const url = `https://api.themoviedb.org/3/collection/${collectionId}?api_key=${process.env.TMDB_Credentials}`;
        const apiResponse = await axios.get(url);
        collectionCache.set(collectionId, apiResponse.data);
        response.status(200).json(apiResponse.data);
    } catch (error) {
        logError(user, '/collection', error).catch(() => {});
        response.status(202).send("UKE");
    }
});

app.post('/favourite', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, favId} = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/favourites`).once('value');
        if (snapshot.val() == "nil") {
            db.ref(`users/${user}`).set({ favourites: JSON.stringify([favId])})
        } else {
            let favourites = JSON.parse(snapshot.val())
            favourites.push(favId)
            db.ref(`users/${user}`).update({ favourites: JSON.stringify(favourites)})
        }
        response.status(200)
        response.send("Success")
    } else {
        response.status(202)
        response.send("UNV")
    }
})

app.post('/unfavourite', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, favId} = request.body
    const db = admin.database();
    console.log(favId);
    if (await Authenticate(user, token)) {
        console.log("Auth passed");
        const snapshot = await db.ref(`users/${user}/favourites`).once('value');
        if (snapshot.val() == "nil") {
            response.status(202)
            response.send("UFE")
            console.log("No favs");
        } else {
            let favourites = JSON.parse(snapshot.val())
            favourites.splice(favourites.indexOf(favId), 1)
            db.ref(`users/${user}`).update({ favourites: JSON.stringify(favourites)})
        }
        response.status(200)
        response.send("Success")
    } else {
        response.status(202)
        response.send("UNV")
    }
})

app.post('/mylist/add', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, itemId} = request.body;
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/watchlist`).once('value');
        const raw = snapshot.val();
        if (!raw || raw === "nil") {
            db.ref(`users/${user}`).update({ watchlist: JSON.stringify([itemId]) });
        } else {
            let watchlist = JSON.parse(raw);
            if (!watchlist.includes(itemId)) {
                watchlist.push(itemId);
                db.ref(`users/${user}`).update({ watchlist: JSON.stringify(watchlist) });
            }
        }
        response.status(200).send("Success");
    } else {
        response.status(202).send("UNV");
    }
});

app.post('/mylist/remove', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, itemId} = request.body;
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/watchlist`).once('value');
        const raw = snapshot.val();
        if (!raw || raw === "nil") {
            response.status(202).send("UFE");
            return;
        }
        let watchlist = JSON.parse(raw);
        watchlist = watchlist.filter(id => id !== itemId);
        db.ref(`users/${user}`).update({ watchlist: JSON.stringify(watchlist) });
        response.status(200).send("Success");
    } else {
        response.status(202).send("UNV");
    }
});

app.post('/home-mylist', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snap = await db.ref(`users/${user}/watchlist`).once('value');
        const raw = snap.val();
        let watchlistArr = [];
        try { if (raw && raw !== "nil") watchlistArr = JSON.parse(raw); } catch {}
        const watchlistData = await Promise.all(watchlistArr.map(id => GetInfo(id)));
        response.status(200).json({
            watchlist: raw || '[]',
            watchlistData: watchlistData.filter(Boolean).reverse(),
        });
    } else {
        response.status(202).send("UDE");
    }
});

app.post('/continue', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, favId} = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/continues`).once('value');
        if (snapshot.val() == "nil") {
            db.ref(`users/${user}`).set({ continues: JSON.stringify([favId])})
        } else {
            let continues = JSON.parse(snapshot.val())
           if (continues.includes(favId)){
                continues.splice(continues.indexOf(favId), 1)
                continues.push(favId)
                db.ref(`users/${user}`).update({ continues: JSON.stringify(continues)})
           } else {
                continues.push(favId)
                db.ref(`users/${user}`).update({ continues: JSON.stringify(continues)})
           }
        }
        response.status(200)
        response.send("Success")
    } else {
        response.status(202)
        response.send("UNV")
    }
})

app.post('/uncontinue', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, favId} = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/continues`).once('value');
        if (snapshot.val() == "nil") {
            response.status(202)
            response.send("UFE")
        } else {
            let continues = JSON.parse(snapshot.val())
            continues.splice(continues.indexOf(favId), 1)
            db.ref(`users/${user}`).update({ continues: JSON.stringify(continues)})
        }
        response.status(200)
        response.send("Success")
    } else {
        response.status(202)
        response.send("UNV")
    }
})


app.post('/progress_update', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, progID, progStatus} = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/progress/${progID}`).once('value');
        
        if (snapshot.exists()) {
            await db.ref(`users/${user}/progress/${progID}`).update({status: progStatus })
        } else {
            // add data
            await db.ref(`users/${user}/progress/${progID}`).set({status: progStatus })
        }
        response.status(200)
        response.send("Success")
    } else {
        response.status(202)
        response.send("UNV")
    }
})

app.post('/progress_retrieve', async (request, response) => {

    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const {user, token, progID} = request.body
    const db = admin.database();

    if (await Authenticate(user, token)) {
        const snapshot = await db.ref(`users/${user}/progress/${progID}`).once('value');

        if (snapshot.exists()) {
            let ReturnVal = snapshot.val()
            response.status(200)
            response.send({
                season: ReturnVal.status.split(";")[0],
                episode: ReturnVal.status.split(";")[1]
            })
        } else {
            response.status(404)
            response.send("VNF")
        }

    } else {
        response.status(202)
        response.send("UNV")
    }
})

// ── Resume playback position (cross-device) ──────────────────────────────────
// Stored per "posKey": movies use the content id ("m123"); TV episodes use
// "t123_s1_e2" so each episode resumes independently. We also stash a
// series/movie-level percentage under positionsPct/{contentId} so the home
// Continue-Watching cards can render a progress bar without a per-episode key.
// RTDB keys can't contain . # $ [ ] / — the posKey format avoids all of them.

app.post('/position/update', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, posKey, contentId, position, duration, pct } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!posKey) return response.status(400).send("posKey required");
    try {
        const db = admin.database();
        const pos = Number(position) || 0;
        const dur = Number(duration) || 0;
        await db.ref(`users/${user}/positions/${posKey}`).set({
            position: pos,
            duration: dur,
            updatedAt: Date.now(),
        });
        // Series/movie-level percentage for Continue-Watching progress bars.
        if (contentId) {
            const ratio = Number(pct);
            const clamped = isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : (dur > 0 ? Math.min(1, pos / dur) : 0);
            await db.ref(`users/${user}/positionsPct/${contentId}`).set(+clamped.toFixed(4));
            // Near the end of an episode counts as watched on the detail page.
            const watchedKey = watchedKeyFromPosition(posKey, contentId, pos, dur);
            if (watchedKey) {
                await db.ref(`users/${user}/watched/${contentId}/${watchedKey}`).set(Date.now());
            }
        }
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/position/update', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/position/retrieve', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, posKey } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!posKey) return response.status(400).send("posKey required");
    try {
        const db = admin.database();
        const snap = await db.ref(`users/${user}/positions/${posKey}`).once('value');
        if (!snap.exists()) return response.status(404).send("VNF");
        const v = snap.val();
        response.status(200).json({ position: v.position || 0, duration: v.duration || 0, updatedAt: v.updatedAt || 0 });
    } catch (error) {
        logError(user, '/position/retrieve', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

// Batch percentage map for the home Continue-Watching bars (cross-device).
app.post('/position/percentages', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const snap = await db.ref(`users/${user}/positionsPct`).once('value');
        response.status(200).json(snap.val() || {});
    } catch (error) {
        logError(user, '/position/percentages', error).catch(() => {});
        response.status(200).json({});
    }
});

// ── Cross-device user preferences (e.g. autoNext) ────────────────────────────
// Stored at users/{user}/prefs so a setting flipped on one device applies
// everywhere on next load.
app.post('/prefs/get', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const snap = await db.ref(`users/${user}/prefs`).once('value');
        response.status(200).json(snap.val() || {});
    } catch (error) {
        logError(user, '/prefs/get', error).catch(() => {});
        response.status(200).json({});
    }
});

app.post('/prefs/set', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, key, value } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!key || typeof key !== 'string') return response.status(400).send("key required");
    try {
        const db = admin.database();
        await db.ref(`users/${user}/prefs/${key}`).set(value);
        adminAlert('settings', user, `${user} changed a setting: ${key.slice(0, 40)} → ${JSON.stringify(value)?.slice(0, 40)}`).catch(() => {});
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/prefs/set', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

// ── New-episode / new-season notifications ───────────────────────────────────
// A daily job compares each followed TV show (from users' watchlists +
// favourites) against TMDB and drops a notification into users/{user}/
// notifications when a new episode or season appears. Detection logic lives in
// lib/notifications.js (pure + unit tested); this wires it to TMDB + Firebase.

async function fetchShowStatus(tvId) {
    try {
        const url = `https://api.themoviedb.org/3/tv/${tvId}?api_key=${process.env.TMDB_Credentials}`;
        const r = await axios.get(url);
        const d = r.data;
        return {
            name: d.name || d.title,
            number_of_seasons: d.number_of_seasons,
            number_of_episodes: d.number_of_episodes,
            last_episode_to_air: d.last_episode_to_air,
            poster_path: d.poster_path,
        };
    } catch {
        return null;
    }
}

let lastNewEpisodeCheck = 0;
async function checkNewEpisodes() {
    const db = admin.database();
    const usersSnap = await db.ref('users').once('value');
    const followers = collectShowFollowers(usersSnap.val() || {});
    let notified = 0;

    for (const [contentId, fans] of followers) {
        try {
            const show = await fetchShowStatus(contentId.slice(1));
            if (!show) continue;
            const prevSnap = await db.ref(`showTracking/${contentId}`).once('value');
            const prev = prevSnap.exists() ? prevSnap.val() : null;
            const { snapshot, notifications } = detectShowChanges(prev, show);
            await db.ref(`showTracking/${contentId}`).set(snapshot);

            for (const note of notifications) {
                for (const username of fans) {
                    await db.ref(`users/${username}/notifications`).push({
                        ...note,
                        contentId,
                        title: show.name || 'A show you follow',
                        poster_path: show.poster_path || null,
                        ts: Date.now(),
                        seen: false,
                    });
                    notified++;
                }
            }
        } catch (e) {
            logError('system', 'checkNewEpisodes', e).catch(() => {});
        }
    }
    lastNewEpisodeCheck = Date.now();
    console.log(`[checkNewEpisodes] ${followers.size} shows checked, ${notified} notifications sent`);
    return { shows: followers.size, notified };
}

// Run daily, and once ~1 min after boot (first run only records baselines).
setInterval(() => { checkNewEpisodes().catch(() => {}); }, 24 * 60 * 60 * 1000);
setTimeout(() => { checkNewEpisodes().catch(() => {}); }, 60 * 1000);

// Manual / external-cron trigger (admin only).
app.post('/admin/check-new-episodes', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    try {
        const result = await checkNewEpisodes();
        response.status(200).json({ ok: true, ...result, lastNewEpisodeCheck });
    } catch (error) {
        logError(user, '/admin/check-new-episodes', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/notifications', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const snap = await db.ref(`users/${user}/notifications`).orderByChild('ts').limitToLast(50).once('value');
        const val = snap.val() || {};
        const notifications = Object.entries(val)
            .map(([id, n]) => ({ id, ...n }))
            .sort((a, b) => (b.ts || 0) - (a.ts || 0));
        const unread = notifications.filter(n => !n.seen).length;
        response.status(200).json({ notifications, unread });
    } catch (error) {
        logError(user, '/notifications', error).catch(() => {});
        response.status(200).json({ notifications: [], unread: 0 });
    }
});

app.post('/notifications/seen', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, ids } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        if (Array.isArray(ids) && ids.length) {
            const updates = {};
            for (const id of ids) updates[`${id}/seen`] = true;
            await db.ref(`users/${user}/notifications`).update(updates);
        } else {
            // Mark all as seen.
            const snap = await db.ref(`users/${user}/notifications`).once('value');
            const val = snap.val() || {};
            const updates = {};
            for (const id of Object.keys(val)) updates[`${id}/seen`] = true;
            if (Object.keys(updates).length) await db.ref(`users/${user}/notifications`).update(updates);
        }
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/notifications/seen', error).catch(() => {});
        response.status(500).send(error.message);
    }
});



// ── Reviews — one review per user per content, publicly readable ──
app.post('/review', async (req, res) => {
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, contentId, rating, text } = req.body;
    if (!await Authenticate(user, token)) return res.status(202).send("UNV");
    if (await CommentsDisabled(user)) return res.status(403).json({ error: 'Comments are disabled for this account' });

    const r = parseInt(rating);
    if (!contentId || isNaN(r) || r < 1 || r > 5) return res.status(400).json({ error: 'Invalid data' });

    const db = admin.database();
    await db.ref(`reviews/${contentId}/${user}`).set({
        username: user,
        rating: r,
        text: String(text || '').trim().slice(0, 3000),
        timestamp: Date.now(),
    });
    res.json({ success: true });
});

async function loadReviews(contentId) {
    if (!contentId) return [];
    const snap = await admin.database().ref(`reviews/${contentId}`).once('value');
    const val = snap.val();
    return val ? Object.values(val).sort((a, b) => b.timestamp - a.timestamp) : [];
}

app.get('/reviews', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({ reviews: await loadReviews(req.query.contentId) });
});

// Signed-in variant used by the app: accounts in no-comment mode get nothing.
app.post('/reviews', async (req, res) => {
    const { user, token, contentId } = req.body;
    if (user && await Authenticate(user, token) && await CommentsDisabled(user)) {
        return res.json({ reviews: [], commentsDisabled: true });
    }
    res.json({ reviews: await loadReviews(contentId) });
});

app.post('/recently-reviewed', async (req, res) => {
    const { user, token } = req.body;
    if (user && await Authenticate(user, token) && await CommentsDisabled(user)) {
        return res.json({ items: [], commentsDisabled: true });
    }
    recentlyReviewed(req, res);
});

app.get('/recently-reviewed', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    recentlyReviewed(req, res);
});

async function recentlyReviewed(req, res) {
    try {
        const db = admin.database();
        const snap = await db.ref('reviews').once('value');
        const val = snap.val();
        if (!val) return res.json({ items: [] });

        // For each contentId find the most recent review timestamp
        const contentLatest = Object.entries(val).map(([contentId, userReviews]) => {
            const latest = Math.max(...Object.values(userReviews).map(r => r.timestamp || 0));
            return { contentId, latest };
        });

        // Sort by most recent, take top 5 unique titles
        contentLatest.sort((a, b) => b.latest - a.latest);
        const top5 = contentLatest.slice(0, 5);

        const items = await Promise.all(top5.map(async ({ contentId, latest }) => {
            try {
                const data = await GetInfo(contentId);
                if (!data) return null;
                const mediaType = contentId.slice(0, 1) === 'm' ? 'movie' : 'tv';
                const logo_path = await getTMDBLogo(mediaType, data.id);
                return { ...data, logo_path, _reviewedAt: latest };
            } catch {
                return null;
            }
        }));

        res.json({ items: items.filter(Boolean) });
    } catch (e) {
        console.error('[recently-reviewed]', e.message);
        res.status(500).json({ items: [] });
    }
}

app.post('/track', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, event, data } = request.body;
    if (!await Authenticate(user, token)) {
        return response.status(202).send("UNV");
    }
    logAnalytic(user, event, data).catch(() => {});
    response.status(200).send("OK");
});

// ── Intro / welcome video ────────────────────────────────────────────────────
// A global config (config/introVideo = { enabled, version }) gates the popup;
// each user stores the version they last watched (users/{u}/introSeenVersion).
// Show when enabled AND the user hasn't seen the current version. Admin can
// disable it or bump the version to re-show it to everyone.

async function getIntroConfig() {
    const db = admin.database();
    const snap = await db.ref('config/introVideo').once('value');
    const cfg = snap.val() || {};
    return { enabled: cfg.enabled !== false, version: cfg.version || 1 };
}

app.post('/intro/status', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const { enabled, version } = await getIntroConfig();
        const seenSnap = await db.ref(`users/${user}/introSeenVersion`).once('value');
        const seenVersion = seenSnap.val() || 0;
        response.status(200).json({ show: enabled && seenVersion < version, version });
    } catch (error) {
        logError(user, '/intro/status', error).catch(() => {});
        response.status(200).json({ show: false, version: 1 });
    }
});

app.post('/intro/seen', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, version } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const v = parseInt(version) || (await getIntroConfig()).version;
        await db.ref(`users/${user}`).update({ introSeenVersion: v });
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/intro/seen', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/admin/intro/set', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, enabled, bumpVersion } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    try {
        const db = admin.database();
        const cfg = await getIntroConfig();
        const next = {
            enabled: typeof enabled === 'boolean' ? enabled : cfg.enabled,
            version: bumpVersion ? cfg.version + 1 : cfg.version,
        };
        await db.ref('config/introVideo').set(next);
        response.status(200).json(next);
    } catch (error) {
        logError(user, '/admin/intro/set', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

// "Year in Review" promo toast — same versioning scheme as the intro video:
// each user sees the toast until they've acknowledged the current promo
// version, and the admin reset bumps the version to re-issue it to everyone.
async function getStatsPromoVersion() {
    const snap = await admin.database().ref('config/statsPromo/version').once('value');
    return parseInt(snap.val()) || 1;
}

app.post('/stats/promo-status', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const version = await getStatsPromoVersion();
        const seenSnap = await admin.database().ref(`users/${user}/statsPromoSeenVersion`).once('value');
        const seenVersion = parseInt(seenSnap.val()) || 0;
        response.status(200).json({ show: seenVersion < version, version });
    } catch (error) {
        logError(user, '/stats/promo-status', error).catch(() => {});
        response.status(200).json({ show: false, version: 1 });
    }
});

app.post('/stats/promo-seen', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const version = await getStatsPromoVersion();
        await admin.database().ref(`users/${user}`).update({ statsPromoSeenVersion: version });
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/stats/promo-seen', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/admin/stats-promo/reset', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    try {
        const version = (await getStatsPromoVersion()) + 1;
        await admin.database().ref('config/statsPromo').set({ version });
        response.status(200).json({ version });
    } catch (error) {
        logError(user, '/admin/stats-promo/reset', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/admin/data', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await AuthenticateAdmin(user, token)) {
        return response.status(403).send("Forbidden");
    }
    try {
        const db = admin.database();
        // The activity feed has its own filtered endpoint (/admin/analytics).
        const [errorsSnap, usersSnap, alertsSnap] = await Promise.all([
            db.ref('admin/errors').orderByChild('timestamp').limitToLast(100).once('value'),
            db.ref('users').once('value'),
            db.ref('admin/alerts').orderByChild('timestamp').limitToLast(100).once('value'),
        ]);
        const alerts = alertsSince(alertsSnap.val(), 0, 100).reverse();
        const errors = errorsSnap.val()
            ? Object.values(errorsSnap.val()).sort((a, b) => b.timestamp - a.timestamp)
            : [];
        const usersVal = usersSnap.val() || {};
        const users = Object.keys(usersVal);
        // Per-user total watch time (seconds) summed from watch_sessions, plus a
        // grand total — computed from the users node we already loaded.
        const watchTotals = {};
        let watchTotalAll = 0;
        for (const [uname, u] of Object.entries(usersVal)) {
            const sessions = u.watch_sessions ? Object.values(u.watch_sessions) : [];
            const secs = sessions.reduce((sum, s) => sum + (s.duration || 0), 0);
            watchTotals[uname] = secs;
            watchTotalAll += secs;
        }
        // How many users have seen the current intro-video version.
        const introCfgSnap = await db.ref('config/introVideo').once('value');
        const introConfig = introCfgSnap.val() || { enabled: true, version: 1 };
        const introSeenCount = Object.values(usersVal)
            .filter(u => (u.introSeenVersion || 0) >= (introConfig.version || 1)).length;
        const noCommentUsers = users.filter(u => usersVal[u]?.noComments === true);
        // Music use per user: library size, playlists, recorded listening time.
        const music = {};
        for (const [uname, u] of Object.entries(usersVal)) {
            const songs = Object.keys(u?.songs || {}).length;
            const playlists = Object.keys(u?.playlists || {}).length;
            const listenSeconds = Math.round(Object.values(u?.music_listens || {}).reduce((sum, l) => sum + (Number(l?.seconds) || 0), 0));
            if (songs || playlists || listenSeconds) music[uname] = { songs, playlists, listenSeconds };
        }
        response.status(200).json({ errors, users, watchTotals, watchTotalAll, introConfig, introSeenCount, noCommentUsers, music, alerts });
    } catch (error) {
        logError('manav', '/admin/data', error).catch(() => {});
        response.status(200).json({ errors: [], users: [], fetchError: error.message });
    }
});

app.post('/admin/user-stats', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, targetUser } = request.body;
    if (!await AuthenticateAdmin(user, token)) {
        return response.status(403).send("Forbidden");
    }
    try {
        const db = admin.database();
        const sessionsSnap = await db.ref(`users/${targetUser}/watch_sessions`).orderByChild('timestamp').limitToLast(50).once('value');
        const sessions = sessionsSnap.val()
            ? Object.values(sessionsSnap.val()).sort((a, b) => b.timestamp - a.timestamp)
            : [];
        const totalSeconds = sessions.reduce((sum, s) => sum + (s.duration || 0), 0);
        response.status(200).json({ sessions, totalSeconds });
    } catch (error) {
        logError('manav', '/admin/user-stats', error).catch(() => {});
        response.status(200).json({ sessions: [], totalSeconds: 0 });
    }
});

app.post('/watch-time', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, contentId, contentName, duration } = request.body;
    if (!await Authenticate(user, token)) {
        return response.status(202).send("UNV");
    }
    try {
        if (!duration || duration < 10) { response.status(200).send("OK"); return; }
        const db = admin.database();
        await db.ref(`users/${user}/watch_sessions`).push({
            contentId: contentId || '',
            contentName: contentName || 'Unknown',
            duration: Math.round(duration),
            timestamp: Date.now()
        });
        response.status(200).send("OK");
    } catch (error) {
        logError(user, '/watch-time', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/user/stats', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) {
        return response.status(202).send("UNV");
    }
    try {
        const db = admin.database();
        const sessionsSnap = await db.ref(`users/${user}/watch_sessions`)
            .orderByChild('timestamp')
            .limitToLast(50)
            .once('value');
        const sessions = sessionsSnap.val()
            ? Object.values(sessionsSnap.val()).sort((a, b) => b.timestamp - a.timestamp)
            : [];
        const totalSeconds = sessions.reduce((sum, s) => sum + (s.duration || 0), 0);
        response.status(200).json({ sessions, totalSeconds });
    } catch (error) {
        logError(user, '/user/stats', error).catch(() => {});
        response.status(200).json({ sessions: [], totalSeconds: 0 });
    }
});

// Year-in-review aggregation over the FULL session history (lib/stats.js does
// the math; only the top titles get TMDB-enriched, so the expensive part is
// bounded regardless of history size).
app.post('/stats/wrapped', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const [snap, listensSnap] = await Promise.all([
            db.ref(`users/${user}/watch_sessions`).once('value'),
            db.ref(`users/${user}/music_listens`).once('value'),
        ]);
        const sessions = snap.val() ? Object.values(snap.val()) : [];
        const agg = aggregateWatchSessions(sessions);

        // Enrich top titles with art + genres (cached TMDB lookups).
        const enriched = await Promise.all(agg.topTitles.map(async t => {
            if (!t.contentId) return { ...t, poster_path: null, backdrop_path: null, genres: [] };
            const info = await GetInfo(t.contentId).catch(() => null);
            return {
                ...t,
                poster_path: info?.poster_path || null,
                backdrop_path: info?.backdrop_path || null,
                genres: (info?.genre_ids || []).map(id => GENRE_NAMES[id]).filter(Boolean),
            };
        }));

        response.status(200).json({
            ...agg,
            topTitles: enriched,
            genres: genreBreakdown(enriched),
            music: aggregateListening(listensSnap.val()),
        });
    } catch (error) {
        logError(user, '/stats/wrapped', error).catch(() => {});
        response.status(200).json(null);
    }
});

// ── Episode-level watched tracking ──────────────────────────────────────────
// users/{u}/watched/{contentId} = { "s<season>e<episode>": timestamp }.
// Stored as a native RTDB object (not a JSON string) so bulk season updates
// are one atomic multi-path write with no read-modify-write race.

// ── Next up ─────────────────────────────────────────────────────────────────
// Which episode to offer per show (Continue Watching + the detail page's Play).
// Season structure is cached for a few hours so newly aired episodes show up.
const showStructureCache = new Map();   // tmdbId -> { ts, data }
const SHOW_STRUCTURE_TTL_MS = 6 * 60 * 60 * 1000;
async function getShowStructure(tmdbId) {
    const hit = showStructureCache.get(tmdbId);
    if (hit && Date.now() - hit.ts < SHOW_STRUCTURE_TTL_MS) return hit.data;
    const r = await axios.get(`https://api.themoviedb.org/3/tv/${tmdbId}?api_key=${process.env.TMDB_Credentials}`, { timeout: 10000 });
    const data = showStructure(r.data);
    if (showStructureCache.size >= 1000) showStructureCache.delete(showStructureCache.keys().next().value);
    showStructureCache.set(tmdbId, { ts: Date.now(), data });
    return data;
}

app.post('/next-up', async (request, response) => {
    const { user, token, ids } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    const tvIds = (Array.isArray(ids) ? ids : []).map(String).filter(id => /^t\d{1,12}$/.test(id)).slice(0, 40);
    const db = admin.database();
    const result = {};
    await Promise.all(tvIds.map(async (id) => {
        try {
            const [progressSnap, watchedSnap, structure] = await Promise.all([
                db.ref(`users/${user}/progress/${id}`).once('value'),
                db.ref(`users/${user}/watched/${id}`).once('value'),
                getShowStructure(id.slice(1)),
            ]);
            const [ps, pe] = String(progressSnap.val()?.status || '').split(';').map(Number);
            const progress = ps >= 1 && pe >= 1 ? { season: ps, episode: pe } : null;
            let positionPct = null;
            if (progress) {
                const pos = (await db.ref(`users/${user}/positions/playbackPos_${id}_s${ps}_e${pe}`).once('value')).val();
                if (pos?.duration > 0) positionPct = pos.position / pos.duration;
            }
            const next = nextUpEpisode({ ...structure, progress, watched: watchedSnap.val() || {}, positionPct });
            if (next) result[id] = next;
        } catch { /* skip this show */ }
    }));
    response.json(result);
});

// How far into each episode of one season (for the detail page's bars).
app.post('/position/season', async (request, response) => {
    const { user, token, contentId, season } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    const s = parseInt(season);
    if (!/^t\d{1,12}$/.test(String(contentId || '')) || !(s >= 0)) return response.status(400).json({});
    try {
        const prefix = `playbackPos_${contentId}_s${s}_e`;
        const snap = await admin.database().ref(`users/${user}/positions`).orderByKey().startAt(prefix).endAt(prefix + '\uf8ff').once('value');
        response.json(seasonProgress(snap.val(), contentId, s));
    } catch (error) {
        logError(user, '/position/season', error).catch(() => {});
        response.json({});
    }
});

app.post('/watched/get', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, contentId } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!/^[mt]\d{1,12}$/.test(String(contentId || ''))) return response.status(400).json({ error: 'valid contentId required' });
    try {
        const snap = await admin.database().ref(`users/${user}/watched/${contentId}`).once('value');
        response.status(200).json({ watched: snap.val() || {} });
    } catch (error) {
        logError(user, '/watched/get', error).catch(() => {});
        response.status(200).json({ watched: {} });
    }
});

app.post('/watched/update', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, contentId, season, episodes, watched } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!/^[mt]\d{1,12}$/.test(String(contentId || ''))) return response.status(400).json({ error: 'valid contentId required' });
    const update = buildWatchedUpdate(season, episodes, watched === true, Date.now());
    if (!update) return response.status(400).json({ error: 'season + episodes[] required' });
    try {
        await admin.database().ref(`users/${user}/watched/${contentId}`).update(update);
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/watched/update', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/account/info', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) {
        return response.status(202).send("UNV");
    }
    try {
        const db = admin.database();
        const [emailSnap, avatarSnap] = await Promise.all([
            db.ref(`users/${user}/email`).once('value'),
            db.ref(`users/${user}/avatar`).once('value'),
        ]);
        response.status(200).json({ username: user, email: emailSnap.val() || '', avatar: avatarSnap.val() || 0 });
    } catch (error) {
        logError(user, '/account/info', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/account/change-password', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, currentPassword, newPassword } = request.body;
    if (!await Authenticate(user, token)) {
        return response.status(202).send("UNV");
    }
    try {
        if (!newPassword || newPassword.length < 6) {
            return response.status(200).send("PWS");
        }
        const db = admin.database();
        const storedPwSnap = await db.ref(`users/${user}/password`).once('value');
        if (storedPwSnap.val() !== currentPassword) {
            return response.status(200).send("ILD");
        }
        await db.ref(`users/${user}`).update({ password: newPassword });
        // Invalidate cache so new password takes effect
        userCache.delete(user);
        adminAlert('settings', user, `${user} changed their password`).catch(() => {});
        response.status(200).send("PUS");
    } catch (error) {
        logError(user, '/account/change-password', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

// ── Profile pictures ────────────────────────────────────────────────────────
// Files live on disk (named by a hash of the username, see lib/avatar.js);
// users/{user}/avatar holds the upload time, which doubles as the version
// clients put in the URL so a new picture isn't hidden by the cache.
const AVATAR_DIR = process.env.AVATAR_DIR || path.join(os.homedir(), 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
const avatarPath = (user) => path.join(AVATAR_DIR, avatarFileName(user));

app.post('/account/avatar', async (req, res) => {
    const { user, token, image } = req.body || {};
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const parsed = parseAvatarDataUrl(image);
    if (!parsed) return res.status(400).json({ error: 'That picture could not be used — try a JPEG or PNG.' });
    try {
        const tmp = `${avatarPath(user)}.${Date.now()}.part`;
        await fs.promises.writeFile(tmp, parsed.buffer);
        await fs.promises.rename(tmp, avatarPath(user));
        const version = Date.now();
        await admin.database().ref(`users/${user}/avatar`).set(version);
        adminAlert('settings', user, `${user} changed their profile picture`).catch(() => {});
        res.json({ avatar: version });
    } catch (e) {
        logError(user, '/account/avatar', e).catch(() => {});
        res.status(500).json({ error: 'Could not save the picture' });
    }
});

app.post('/account/avatar/delete', async (req, res) => {
    const { user, token } = req.body || {};
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        await fs.promises.rm(avatarPath(user), { force: true });
        await admin.database().ref(`users/${user}/avatar`).remove();
        adminAlert('settings', user, `${user} removed their profile picture`).catch(() => {});
        res.json({ avatar: 0 });
    } catch (e) {
        logError(user, '/account/avatar/delete', e).catch(() => {});
        res.status(500).json({ error: 'Could not remove the picture' });
    }
});

// Public, like any profile picture. With ?v=<version> the URL changes on
// every upload, so it can be cached for good; without it, only briefly.
app.get('/avatar/:user', async (req, res) => {
    let buf;
    try { buf = await fs.promises.readFile(avatarPath(req.params.user)); } catch { return res.status(404).end(); }
    const type = sniffImageType(buf);
    if (!type) return res.status(404).end();
    res.setHeader('Content-Type', type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    res.end(buf);
});

// AI recommendations are served stale-while-revalidate from a per-user cache
// at users/{user}/recCache/{mode} ({ items: JSON string, ts, inputKey }):
// cached rows return instantly, and a background recompute runs when the
// cache is older than the TTL or the library that produced it changed
// (inputKey mismatch — see lib/recs.js). Only a user's very first request
// (no cache anywhere) waits on the live Gemini pipeline.
const REC_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const recRefreshInFlight = new Set();

async function computeRecommendations(user, mode) {
    const db = admin.database();
    const [favsSnap, contsSnap] = await Promise.all([
        db.ref(`users/${user}/favourites`).once('value'),
        db.ref(`users/${user}/continues`).once('value')
    ]);
    const favIds  = JSON.parse(favsSnap.val()  || '[]');
    const contIds = JSON.parse(contsSnap.val() || '[]');

    const ids = recSourceIds(favIds, contIds, mode);
    const sourceKey = recSourceKey(favIds, contIds, mode);
    if (ids.length === 0) return { items: [], sourceKey, hadSources: false };

    const contentInfo = (await Promise.all(ids.map(id => GetInfo(id).catch(() => null)))).filter(Boolean);
    if (contentInfo.length === 0) return { items: [], sourceKey, hadSources: false };

    // Filter out anything already in favourites or continue-watching
    const existingIdSet = new Set([...favIds, ...contIds].map(id => String(id.slice(1))));

    const llmRecs = await getRecommendationsWithRetry(contentInfo, mode);

    const recDetails = (await Promise.all(llmRecs.map(async rec => {
        try {
            const found = await searchTMDBByTitle(rec.title, rec.year, rec.type);
            if (!found) return null;
            const info = await GetInfo((found.type === 'tv' ? 't' : 'm') + found.id);
            if (!info) return null;
            info.logo_path = await getTMDBLogo(found.type, found.id);
            return info;
        } catch { return null; }
    }))).filter(r => r && !existingIdSet.has(String(r.id)));

    return { items: recDetails.slice(0, 5), sourceKey, hadSources: true };
}

// Recompute + store, deduped so concurrent requests (or several devices)
// don't fan out into parallel Gemini calls for the same user+mode.
async function refreshRecCache(user, mode) {
    const key = `${user}:${mode}`;
    if (recRefreshInFlight.has(key)) return null;
    recRefreshInFlight.add(key);
    try {
        const { items, sourceKey, hadSources } = await computeRecommendations(user, mode);
        // An empty result from real sources means the pipeline hiccuped
        // (LLM/TMDB); keep whatever cache exists rather than blanking it.
        if (items.length === 0 && hadSources) return items;
        await admin.database().ref(`users/${user}/recCache/${mode}`).set({
            items: JSON.stringify(items),
            ts: Date.now(),
            inputKey: sourceKey,
        });
        return items;
    } finally {
        recRefreshInFlight.delete(key);
    }
}

async function handleRecommendations(request, response, mode) {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");

    try {
        const db = admin.database();
        const cached = (await db.ref(`users/${user}/recCache/${mode}`).once('value')).val();
        const items = parseCachedRecItems(cached);

        if (items) {
            // Serve stale immediately; revalidate behind the response.
            response.status(200).json(items);
            const [favsSnap, contsSnap] = await Promise.all([
                db.ref(`users/${user}/favourites`).once('value'),
                db.ref(`users/${user}/continues`).once('value')
            ]);
            const sourceKey = recSourceKey(
                JSON.parse(favsSnap.val() || '[]'),
                JSON.parse(contsSnap.val() || '[]'),
                mode
            );
            if (!recCacheIsFresh(cached, sourceKey, Date.now(), REC_CACHE_TTL_MS)) {
                refreshRecCache(user, mode).catch(err => logError(user, `/recommendations/${mode} refresh`, err).catch(() => {}));
            }
            return;
        }

        // First request ever (or unusable cache) — compute inline.
        const fresh = await refreshRecCache(user, mode);
        response.status(200).json(fresh || []);
    } catch (error) {
        console.error(`[/recommendations/${mode}] error:`, error?.response?.status, error?.response?.data ?? error?.message);
        logError(user, `/recommendations/${mode}`, error).catch(() => {});
        response.status(200).json([]);
    }
}

app.post('/recommendations/lifetime', (request, response) => handleRecommendations(request, response, 'lifetime'));
app.post('/recommendations/recent', (request, response) => handleRecommendations(request, response, 'recent'));

// New alerts since a timestamp, for the admin's pop-ups (polled by the app).
app.post('/admin/alerts', async (request, response) => {
    const { user, token, since } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    try {
        const after = Number(since) || 0;
        const snap = await admin.database().ref('admin/alerts').orderByChild('timestamp').startAt(after + 1).limitToLast(50).once('value');
        response.json({ alerts: alertsSince(snap.val(), after), serverNow: Date.now() });
    } catch (error) {
        response.json({ alerts: [], serverNow: Date.now() });
    }
});

// Activity feed with filters (hide people — e.g. the admin's own song plays —
// keep only some people or event types). Looks at a wide recent window so a
// burst from one person doesn't push everyone else out.
const ANALYTICS_WINDOW = 3000;
app.post('/admin/analytics', async (request, response) => {
    const { user, token, filter } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    const list = (v) => (Array.isArray(v) ? v.map(String).slice(0, 50) : []);
    try {
        const snap = await admin.database().ref('admin/analytics/events').orderByChild('timestamp').limitToLast(ANALYTICS_WINDOW).once('value');
        response.json(filterAnalytics(Object.values(snap.val() || {}), {
            excludeUsers: list(filter?.excludeUsers),
            users: list(filter?.users),
            events: list(filter?.events),
        }));
    } catch (error) {
        logError(user, '/admin/analytics', error).catch(() => {});
        response.status(500).json({ events: [], total: 0, counts: {}, people: [], activeUsers: 0 });
    }
});

// YouTube backend health for the admin page: yt-dlp version and upkeep,
// cookies, and a live test of a song lookup and a search.
const YT_TEST_VIDEO = 'jNQXAC9IVRw';   // "Me at the zoo" — the first YouTube video, always up
app.post('/admin/yt-health', async (request, response) => {
    const { user, token } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    const version = await ytDlpVersion();
    let cookies = null;
    try {
        const st = await fs.promises.stat(YT_COOKIES);
        cookies = { usable: ytCookieArgs().length > 0, ageDays: Math.floor((Date.now() - st.mtimeMs) / 86400e3) };
    } catch { /* no cookies file */ }

    const timed = async (fn) => {
        const t = Date.now();
        try { const detail = await fn(); return { ok: true, ms: Date.now() - t, detail }; }
        catch (e) {
            const raw = String(e?.stderr || e?.message || e).trim().split('\n').filter(Boolean).pop() || 'failed';
            const kind = classifyYtError(`${e?.stderr || ''} ${e?.message || ''}`);
            return { ok: false, ms: Date.now() - t, kind, advice: YT_ERROR_ADVICE[kind], error: raw.slice(0, 300) };
        }
    };
    const [download, search] = await Promise.all([
        timed(async () => (await runYtDlp(['--no-playlist', '-f', 'bestaudio[ext=webm]/bestaudio', '--simulate', '--print', '%(title)s',
            `https://www.youtube.com/watch?v=${YT_TEST_VIDEO}`], 45000)).stdout.trim()),
        timed(async () => `${(await searchWithInnertube('never gonna give you up')).songs.length} songs`),
    ]);
    response.json({
        version,
        managed: !process.env.YT_DLP_BIN && !!ytDlpAssetName(process.platform, process.arch),
        upkeep: { ...ytUpkeep },
        cookies,
        download,
        search,
    });
});

app.post('/admin/yt-update', async (request, response) => {
    const { user, token } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    const result = await updateYtDlp('updated from the admin page');
    response.json({ version: await ytDlpVersion(), upkeep: { ...result } });
});

// No-comment mode: the account can't see or post reviews.
app.post('/admin/set-no-comments', async (request, response) => {
    const { user, token, targetUser, enabled } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    if (!isValidUsername(targetUser)) return response.status(400).send("Invalid user");
    try {
        const db = admin.database();
        if (!(await db.ref(`users/${targetUser}`).once('value')).exists()) return response.status(404).send("No such user");
        await db.ref(`users/${targetUser}/noComments`).set(enabled ? true : null);
        response.status(200).json({ noComments: !!enabled });
    } catch (error) {
        logError('manav', '/admin/set-no-comments', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

// Move every review a user has written into reviewsArchive/<user>, hiding it
// from all titles while keeping it restorable.
app.post('/admin/archive-reviews', async (request, response) => {
    const { user, token, targetUser } = request.body;
    if (!await AuthenticateAdmin(user, token)) return response.status(403).send("Forbidden");
    if (!isValidUsername(targetUser)) return response.status(400).send("Invalid user");
    try {
        const db = admin.database();
        const snap = await db.ref('reviews').once('value');
        const { update, count } = buildReviewArchiveUpdate(snap.val(), targetUser, Date.now());
        if (count > 0) await db.ref().update(update);
        response.status(200).json({ archived: count });
    } catch (error) {
        logError('manav', '/admin/archive-reviews', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

app.post('/admin/create-user', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, newUsername, newPassword, newEmail } = request.body;
    if (!await AuthenticateAdmin(user, token)) {
        return response.status(403).send("Forbidden");
    }
    if (!isValidUsername(newUsername)) { response.status(200).send("IUN"); return; }
    if (!isValidEmail(newEmail)) { response.status(200).send("IE"); return; }
    try {
        const exists = await CheckUser(newUsername, newEmail);
        if (exists === 1) { response.status(200).send("UNT"); return; }
        if (exists === 2) { response.status(200).send("ET"); return; }
        const db = admin.database();
        const newToken = GenerateToken();
        await db.ref(`users/${newUsername}`).set({
            password: newPassword,
            email: newEmail,
            favourites: "[]",
            continues: "[]",
            token: newToken,
        });
        await db.ref(`emails/${emailKey(newEmail)}`).set({ user: newUsername });
        response.status(200).send("UCS");
    } catch (error) {
        logError('manav', '/admin/create-user', error).catch(() => {});
        response.status(500).send(error.message);
    }
});

// ── Watch parties ───────────────────────────────────────────────────────────
// Each party is a Firebase RTDB node at /parties/{roomId} holding the shared
// playback state. Clients send state changes via POST and receive updates via
// SSE: the server holds open a `value` listener on the room and pushes every
// change to subscribed clients (except echoing the change back to its actor).


app.post('/party/create', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, contentId, season, episode } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        // Retry a couple of times in case of a (very rare) code collision
        let roomId;
        for (let i = 0; i < 5; i++) {
            roomId = generatePartyCode();
            const existing = await db.ref(`parties/${roomId}`).once('value');
            if (!existing.exists()) break;
        }
        await db.ref(`parties/${roomId}`).set({
            host: user,
            contentId: contentId || '',
            season: parseInt(season) || 1,
            episode: parseInt(episode) || 1,
            position: 0,
            paused: true,
            actor: user,
            lastUpdate: Date.now(),
        });
        // Auto-cleanup after 6 hours of room creation
        setTimeout(() => db.ref(`parties/${roomId}`).remove().catch(() => {}), 6 * 60 * 60 * 1000);
        response.status(200).json({ roomId });
    } catch (error) {
        logError(user, '/party/create', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/party/update', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, roomId, state, clientId } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!roomId || !state || typeof state !== 'object') return response.status(400).json({ error: 'roomId + state required' });
    try {
        const db = admin.database();
        // Only allow whitelisted keys — never let clients write actor/host/lastUpdate directly
        const allowed = ['position', 'paused', 'season', 'episode', 'contentId'];
        // The actor is the unique-per-tab clientId when the client sends one
        // (so the SSE echo filter works even with two tabs under one login).
        // Falls back to the username if the client is on an old build.
        const patch = { actor: clientId || user, lastUpdate: Date.now() };
        for (const k of allowed) if (k in state) patch[k] = state[k];
        await db.ref(`parties/${roomId}`).update(patch);
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/party/update', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/party/info', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, roomId } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const snap = await db.ref(`parties/${roomId}`).once('value');
        if (!snap.exists()) return response.status(404).json({ error: 'Room not found' });
        response.status(200).json(snap.val());
    } catch (error) {
        logError(user, '/party/info', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

// Post a chat message into the room. Messages live at parties/{roomId}/chat
// and are streamed to every peer via the dedicated `chat` SSE channel below.
app.post('/party/chat', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, roomId, text } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    const msg = String(text || '').trim();
    if (!roomId || !msg) return response.status(400).json({ error: 'roomId + text required' });
    try {
        const db = admin.database();
        const exists = await db.ref(`parties/${roomId}`).once('value');
        if (!exists.exists()) return response.status(404).json({ error: 'Room not found' });
        await db.ref(`parties/${roomId}/chat`).push({
            user,
            text: msg.slice(0, 500),
            ts: Date.now(),
        });
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/party/chat', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

// Emoji reactions. Ephemeral — pushed to parties/{roomId}/reactions and
// streamed to peers who are connected *now* via the `reaction` SSE channel
// (history is not replayed). A small allow-list keeps payloads sane.
const ALLOWED_REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👏', '👍', '🎉'];
app.post('/party/react', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, roomId, emoji } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!roomId || !ALLOWED_REACTIONS.includes(emoji)) {
        return response.status(400).json({ error: 'roomId + valid emoji required' });
    }
    try {
        const db = admin.database();
        const exists = await db.ref(`parties/${roomId}`).once('value');
        if (!exists.exists()) return response.status(404).json({ error: 'Room not found' });
        await db.ref(`parties/${roomId}/reactions`).push({ user, emoji, ts: Date.now() });
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/party/react', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

// SSE stream — server pushes every state change on the room to this client.
// Three channels: default (playback state), `chat`, and `presence`.
// Drops echoes back to the same actor that sent them so the originator doesn't
// fight its own updates.
app.get('/party/stream', async (request, response) => {
    const { roomId, user, token, clientId } = request.query;
    if (!await Authenticate(user, token)) return response.status(401).end();
    if (!roomId) return response.status(400).end();

    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.flushHeaders?.();

    // Prime the stream immediately so the client's onopen fires fast and so
    // any reverse-proxy buffer doesn't sit on an empty body for 30s.
    try { response.write(`: connected\n\n`); } catch {}

    const heartbeat = setInterval(() => { try { response.write(':\n\n'); } catch {} }, 25000);

    const db = admin.database();
    const ref = db.ref(`parties/${roomId}`);
    // We filter echoes by the per-tab clientId when present (works correctly
    // with multiple tabs on one user). Falls back to the username for older
    // clients. If neither matches, the update is broadcast.
    const selfActor = clientId || user;
    // Dedupe by the playback signature so chat/presence writes (which don't
    // touch lastUpdate) don't resend identical playback state. Chat history is
    // also stripped from the playback payload so it never bloats these pushes.
    let lastSentSig = null;
    const cb = (snap) => {
        const val = snap.val();
        if (!val) {
            try { response.write(`event: end\ndata: {}\n\n`); } catch {}
            return;
        }
        if (val.actor === selfActor) return;
        const { chat, participants, ...playback } = val;
        const sig = JSON.stringify([playback.position, playback.paused, playback.season, playback.episode, playback.actor, playback.lastUpdate]);
        if (sig === lastSentSig) return;
        lastSentSig = sig;
        try { response.write(`data: ${JSON.stringify(playback)}\n\n`); } catch {}
    };
    ref.on('value', cb);

    // Chat — replays the last 50 messages on connect, then streams new ones.
    // A dedicated channel bypasses the playback echo filter so messages always
    // reach every peer regardless of who last touched playback.
    const chatRef = db.ref(`parties/${roomId}/chat`).limitToLast(50);
    const chatCb = (snap) => {
        const m = snap.val();
        if (!m) return;
        try { response.write(`event: chat\ndata: ${JSON.stringify({ ...m, id: snap.key })}\n\n`); } catch {}
    };
    chatRef.on('child_added', chatCb);

    // Presence — broadcast the participant username list on any join/leave.
    const presenceRef = db.ref(`parties/${roomId}/participants`);
    const presenceCb = (snap) => {
        try { response.write(`event: presence\ndata: ${JSON.stringify(Object.keys(snap.val() || {}))}\n\n`); } catch {}
    };
    presenceRef.on('value', presenceCb);

    // Reactions — ephemeral; only forward ones created AFTER this client
    // connected (no history replay), so a freshly-joined viewer doesn't get a
    // burst of stale emoji.
    const connectedAt = Date.now();
    const reactionsRef = db.ref(`parties/${roomId}/reactions`).limitToLast(5);
    const reactionCb = (snap) => {
        const r = snap.val();
        if (!r || (r.ts || 0) < connectedAt) return;
        try { response.write(`event: reaction\ndata: ${JSON.stringify({ ...r, id: snap.key })}\n\n`); } catch {}
    };
    reactionsRef.on('child_added', reactionCb);

    await db.ref(`parties/${roomId}/participants/${user}`).set(true).catch(() => {});

    const cleanup = () => {
        clearInterval(heartbeat);
        ref.off('value', cb);
        chatRef.off('child_added', chatCb);
        presenceRef.off('value', presenceCb);
        reactionsRef.off('child_added', reactionCb);
        db.ref(`parties/${roomId}/participants/${user}`).remove().catch(() => {});
    };
    request.on('close', cleanup);
    request.on('error', cleanup);
});

// ── Remote control ──────────────────────────────────────────────────────────
// A device (e.g. a TV) exposes itself as a controllable player by opening
// /remote/stream with role=player: that registers it at remotes/{user}/{deviceId}
// for exactly as long as the SSE connection lives, and commands pushed to
// remotes/{user}/{deviceId}/commands are forwarded to it as `command` events
// (then deleted, so the queue never accumulates). Controllers either poll
// /remote/devices or hold their own role=controller stream, which re-emits the
// device list on every change (state reports, connects, disconnects). Same
// SSE-over-RTDB transport as watch parties — no websockets needed.

app.post('/remote/devices', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    try {
        const db = admin.database();
        const snap = await db.ref(`remotes/${user}`).once('value');
        const now = Date.now();
        const devices = Object.entries(snap.val() || {}).map(([id, d]) => deviceSummary(id, d, now));
        response.status(200).json({ devices });
    } catch (error) {
        logError(user, '/remote/devices', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.post('/remote/command', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, deviceId, command } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!isValidDeviceId(deviceId)) return response.status(400).json({ error: 'valid deviceId required' });
    const cmd = sanitizeCommand(command);
    if (!cmd) return response.status(400).json({ error: 'invalid command' });
    try {
        const db = admin.database();
        const devRef = db.ref(`remotes/${user}/${deviceId}`);
        const snap = await devRef.once('value');
        if (!snap.exists()) return response.status(404).json({ error: 'Device not connected' });
        await devRef.child('commands').push({ ...cmd, ts: Date.now() });
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/remote/command', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

// Players report what they're doing (~5s cadence while something is playing)
// so controllers can render live transport UI. Whitelisted like /party/update.
app.post('/remote/state', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, deviceId, state } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");
    if (!isValidDeviceId(deviceId)) return response.status(400).json({ error: 'valid deviceId required' });
    try {
        const db = admin.database();
        const devRef = db.ref(`remotes/${user}/${deviceId}`);
        const snap = await devRef.once('value');
        if (!snap.exists()) return response.status(404).json({ error: 'Device not connected' });
        await devRef.update({
            lastSeen: Date.now(),
            state: { ...sanitizeState(state), updatedAt: Date.now() },
        });
        response.status(200).json({ ok: true });
    } catch (error) {
        logError(user, '/remote/state', error).catch(() => {});
        response.status(500).json({ error: error.message });
    }
});

app.get('/remote/stream', async (request, response) => {
    const { user, token, deviceId, role, name } = request.query;
    if (!await Authenticate(user, token)) return response.status(401).end();
    const asPlayer = role !== 'controller';
    if (asPlayer && !isValidDeviceId(deviceId)) return response.status(400).end();

    response.setHeader('Content-Type', 'text/event-stream');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.flushHeaders?.();
    try { response.write(`: connected\n\n`); } catch {}

    const db = admin.database();

    if (asPlayer) {
        const devRef = db.ref(`remotes/${user}/${deviceId}`);
        // Registration IS the connection: (re)create the node now, remove it on
        // disconnect. `set` (not update) wipes any stale command queue left by
        // a previous connection that died without cleanup.
        //
        // `conn` marks which connection owns the node. The player reconnects on
        // every route change (its topbar remounts), and the OLD connection's
        // close event can arrive AFTER the new connection has re-registered —
        // an unguarded remove() there would delete the fresh registration and
        // orphan the device (commands 404 until the next reconnect). Cleanup
        // therefore only removes the node it still owns.
        const connToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const prev = await devRef.child('state').once('value').catch(() => null);
        await devRef.set({
            name: sanitizeDeviceName(name),
            since: Date.now(),
            lastSeen: Date.now(),
            conn: connToken,
            ...(prev && prev.exists() ? { state: prev.val() } : {}),
        }).catch(() => {});

        // Heartbeat doubles as the online-ness signal (lastSeen drives
        // deviceIsOnline, TTL ~3 beats). Ownership-checked so a lingering old
        // connection can't recreate a node after its removal (a plain update()
        // on a deleted path would resurrect a partial device).
        const heartbeat = setInterval(() => {
            try { response.write(':\n\n'); } catch {}
            devRef.transaction(cur => {
                if (!cur || cur.conn !== connToken) return; // abort — not ours
                cur.lastSeen = Date.now();
                return cur;
            }).catch(() => {});
        }, 25000);

        const connectedAt = Date.now();
        const cmdRef = devRef.child('commands');
        const cmdCb = (snap) => {
            const cmd = snap.val();
            // Forward-then-delete; stale commands from before this connection
            // are dropped so a TV doesn't replay yesterday's queue on boot.
            snap.ref.remove().catch(() => {});
            if (!cmd || (cmd.ts || 0) < connectedAt) return;
            try { response.write(`event: command\ndata: ${JSON.stringify(cmd)}\n\n`); } catch {}
        };
        cmdRef.on('child_added', cmdCb);

        const cleanup = () => {
            clearInterval(heartbeat);
            cmdRef.off('child_added', cmdCb);
            // Atomic ownership check — never delete a newer connection's registration.
            devRef.transaction(cur => (cur && cur.conn === connToken) ? null : cur)
                .catch(() => {});
        };
        request.on('close', cleanup);
        request.on('error', cleanup);
    } else {
        // Controller: live device list. Fires on every state report/connect/
        // disconnect for this account (a handful of devices at most).
        const heartbeat = setInterval(() => { try { response.write(':\n\n'); } catch {} }, 25000);
        const listRef = db.ref(`remotes/${user}`);
        const cb = (snap) => {
            const now = Date.now();
            const devices = Object.entries(snap.val() || {}).map(([id, d]) => deviceSummary(id, d, now));
            try { response.write(`data: ${JSON.stringify(devices)}\n\n`); } catch {}
        };
        listRef.on('value', cb);

        const cleanup = () => {
            clearInterval(heartbeat);
            listRef.off('value', cb);
        };
        request.on('close', cleanup);
        request.on('error', cleanup);
    }
});

// Remote-registry hygiene. Registrations are supposed to die with their SSE
// connection, but a server restart or a proxy hard-drop can leak nodes (the
// close handlers never run). Two backstops:
//  1. Boot purge — every registration in the DB belonged to the previous
//     process, whose connections are gone; clients auto-reconnect and
//     re-register within seconds.
//  2. Periodic sweep — removes anything unseen for 10 minutes. The removal
//     also fires the controllers' list streams, so stale devices disappear
//     from their UIs too.
const REMOTE_STALE_TTL_MS = 10 * 60 * 1000;
admin.database().ref('remotes').remove().catch(() => {});
setInterval(async () => {
    try {
        const db = admin.database();
        const snap = await db.ref('remotes').once('value');
        const stale = collectStaleDevices(snap.val(), Date.now(), REMOTE_STALE_TTL_MS);
        if (stale.length > 0) {
            const update = {};
            for (const [user, deviceId] of stale) update[`${user}/${deviceId}`] = null;
            await db.ref('remotes').update(update);
        }
    } catch (error) {
        logError('system', 'remote-sweep', error).catch(() => {});
    }
}, 5 * 60 * 1000);

//process.env.PORT
const listener = app.listen(3001, (error) => {
    if (error == null) {
        console.log("Server now running on port " + listener.address().port)
        console.log("http://localhost:" + listener.address().port)
    } else {
        console.log(error)
    }
});

const userCache = new Map();

async function Authenticate(user, token) {
    if (userCache.has(user)) {
        if (userCache.get(user).token == token) {
            return true
        } else {
            return false
        }
    } else {
        const db = admin.database();

        const snapshot = await db.ref(`users/${user}/token`).once('value');
        if (snapshot.exists()) {
            if (token == snapshot.val()) {
                userCache.set(user, {
                    token: token,
                    expires: Date.now() + 30 * 24 * 60 * 60 * 1000 // Cache for 1 month
                })
                return true
            }
        }
        return false
    }
    
}

async function AttemptAuth(username, password) {
    const db = admin.database();

    try {
            
        const snapshot = await db.ref(`users/${username}/password`).once('value');
        if (snapshot.exists()) {
            const storedPassword = snapshot.val();
            return storedPassword === password;
        } else {
            return false;
        }
    } catch (error) {
        console.error("Error while authenticating the user: ", error);
        return false;
    }
}
async function FetchUserToken(username) {
    const db = admin.database();
    try {
        const DataSnapshot = await db.ref(`users/${username}/token`).once('value');
        if (DataSnapshot.exists()) {
            return DataSnapshot.val();
        } else {
            return null
        }
    } catch (error) {
        console.log("Error found while fetching user token: " + error)
    }
    return token
}

async function Register(username, password, email) {
    const db = admin.database();
    const newToken = "validation=" + GenerateToken()
    try {

        db.ref(`users/${username}`).set({ 
            password: password,
            email: email,
            favourites: "[]",
            continues: "[]",
            token: newToken,
        })

        db.ref(`emails/${emailKey(email)}`).set({ 
            user: username,
        })

        db.ref(`vlist/${newToken}`).set({ 
            user: username,
        })
    } catch (error) {
        return error
    }

    await OfferVerify(username, newToken, email)
    return 0
}

async function CheckUser(username, email) {
    const db = admin.database();

    const UserSnaphot = await db.ref(`users/${username}`).once('value');
    if (UserSnaphot.exists()) {
        return 1
    }

    const EmailSnapshot = await db.ref(`emails/${emailKey(email)}`).once('value');
    if (EmailSnapshot.exists()) {
        return 2
    }

    return 0
}

async function OfferVerify(username, token, email) {
    if (email == null) {
        const db = admin.database();
        const EmailSnapshot = await db.ref(`users/${username}/email`).once('value');
        email = EmailSnapshot.val();
    }

    email = emailFromKey(email);

    const link = "https://the-golden-hind.web.app/auth/" + token;

    const emailParams = new EmailParams()
        .setFrom(verifyEmailSender)
        .setTo([new Recipient(email, username)])
        .setReplyTo(verifyEmailSender)
        .setSubject("Verify your Golden Hind account")
        .setTemplateId('3yxj6lje7j0gdo2r')
        .setPersonalization([{
            email,
            data: {
                message: [
                    {
                        url: link,
                        image: "https://bucket.mailersendapp.com/351ndgwzmqgzqx8k/pzkmgq7092nl059v/images/a1876ca7-ded6-4072-89d5-a7ec0c9742d4.png",
                        price: "",
                        title: username,
                        priceOld: "",
                        description: "Click the button below to verify your account and set sail.",
                    }
                ]
            }
        }]);

    mailerSend.email.send(emailParams)
        .then(() => console.log(`[verify] Email sent to ${email}`))
        .catch((error) => console.error('[verify] Email error:', error?.response?.body || error.message));
}


async function CommentsDisabled(user) {
    const snap = await admin.database().ref(`users/${user}/noComments`).once('value');
    return snap.val() === true;
}

async function AuthenticateAdmin(user, token) {
    if (user !== 'manav') return false;
    return await Authenticate(user, token);
}

async function logError(user, endpoint, error) {
    try {
        const db = admin.database();
        const message = error?.message || String(error);
        const now = Date.now();
        await db.ref('admin/errors').push({
            user: user || 'anonymous',
            endpoint,
            message,
            timestamp: now
        });
        // The first time a kind of error shows up, it pops up for the admin.
        const result = await db.ref(`admin/errorTypes/${errorSignature(endpoint, message)}`).transaction(cur => (cur
            ? { ...cur, count: (cur.count || 0) + 1, lastSeen: now }
            : { endpoint, message: message.slice(0, 300), firstSeen: now, lastSeen: now, count: 1 }));
        if (result.committed && result.snapshot.val()?.count === 1) {
            await adminAlert('error', user || 'anonymous', `New error on ${endpoint}: ${message.slice(0, 160)}`, { includeAdmin: true });
        }
    } catch (_) {}
}

// Pop-up notice for the admin (admin/alerts). The admin's own actions are
// skipped, except errors.
const ADMIN_USER = 'manav';
async function adminAlert(type, user, message, { includeAdmin = false } = {}) {
    if (user === ADMIN_USER && !includeAdmin) return;
    try {
        await admin.database().ref('admin/alerts').push({ type, user: user || 'anonymous', message, timestamp: Date.now() });
    } catch (_) {}
}

async function logAnalytic(user, event, data) {
    try {
        const db = admin.database();
        await db.ref('admin/analytics/events').push({
            user: user || 'anonymous',
            event,
            data: data || {},
            timestamp: Date.now()
        });
    } catch (_) {}
}

// ── LookMovie helpers ─────────────────────────────────────────────────────────

async function getIMDBId(tmdbId, mediaType) {
    const url = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}/external_ids?api_key=${process.env.TMDB_Credentials}`;
    const res = await axios.get(url);
    return res.data.imdb_id || null; // e.g. "tt0317219"
}

// Episode-level IMDB id from TMDB — what natsuki's self-reported match is
// verified against (natsuki returns episode ids for correct matches, e.g.
// tt0959621 for the Breaking Bad pilot). Cached; null on any failure.
const epImdbCache = new Map();
async function tmdbEpisodeImdbId(tmdbId, season, episode) {
    const key = `${tmdbId}-${season}-${episode}`;
    if (epImdbCache.has(key)) return epImdbCache.get(key);
    try {
        const { data } = await axios.get(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${season}/episode/${episode}?api_key=${process.env.TMDB_Credentials}`, { timeout: 10000 });
        const id = data?.external_ids?.imdb_id || null;
        if (id) epImdbCache.set(key, id);
        return id;
    } catch { return null; }
}


const lookmovieHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Referer': 'https://www.lookmovie2.to/',
};

// ── Server 1 (lmscript.xyz) ───────────────────────────────────────────────────
// Titles are addressed by slug ("<imdb digits>-<title>-<year>"), guessed from
// the TMDB title and year. The slug that works is kept (memory + Firebase).
const LMSCRIPT_API = 'https://lmscript.xyz/v2';
const lmscriptSlugCache = new Map(); // TMDB content id ("m123" / "t456") -> slug

async function getCachedLmscriptSlug(contentId) {
    if (lmscriptSlugCache.has(contentId)) return lmscriptSlugCache.get(contentId);
    const snap = await admin.database().ref(`lmscriptSlugs/${contentId}`).once('value');
    const slug = snap.exists() ? snap.val() : null;
    if (slug) lmscriptSlugCache.set(contentId, slug);
    return slug;
}

// JSON from the Server 1 API, or null (a miss is a 404).
async function fetchLmscriptJson(url, dbg) {
    dbg.push(`Fetching ${url}`);
    try {
        const res = await axios.get(url, { timeout: 10000 });
        return res.data?.id ? res.data : null;
    } catch (e) {
        dbg.push(`HTTP ${e?.response?.status || e.message}`);
        return null;
    }
}

// The title's record (shows/view or movies/view) with the given expansions:
// the cached slug first, then the guesses. Throws if no guess is a title.
async function findLmscriptTitle(contentId, kind, imdbId, title, year, expand, dbg) {
    const cached = await getCachedLmscriptSlug(contentId);
    const guesses = lmscriptSlugGuesses(imdbId, slugify(title), year);
    const slugs = cached ? [cached, ...guesses.filter(s => s !== cached)] : guesses;
    for (const slug of slugs) {
        const data = await fetchLmscriptJson(`${LMSCRIPT_API}/${kind}/view?slug=${encodeURIComponent(slug)}&expand=${expand}`, dbg);
        if (!data) continue;
        if (slug !== cached) {
            lmscriptSlugCache.set(contentId, slug);
            admin.database().ref(`lmscriptSlugs/${contentId}`).set(slug).catch(() => {});
        }
        dbg.push(`Server 1 slug: ${slug}`);
        return data;
    }
    throw new Error(`Could not find "${title}" (${year}) on Server 1`);
}

// Headers the HLS proxy sends upstream: the stream CDN for Server 2 wants a
// vidora.ac referer, everything else gets the lookmovie ones (Server 1).
const streamHeaders = (url) => needsVidoraHeaders(url)
    ? vidoraHeaders
    : { 'Referer': 'https://www.lookmovie2.to/', 'User-Agent': lookmovieHeaders['User-Agent'] };

// HLS proxy — manifests are rewritten, segments are piped (never buffered)
app.get('/proxy/hls', async (req, res) => {
    const raw = req.query.url;
    if (!raw) return res.status(400).send('Missing url');
    const url = decodeURIComponent(raw);

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');

    const isManifest = url.includes('.m3u8');

    try {
        if (isManifest) {
            // Fetch manifest as text, rewrite segment lines/URI attributes, return immediately
            const upstream = await axios.get(url, {
                headers: streamHeaders(url),
                responseType: 'text',
                timeout: 15000,
            });
            const rewritten = rewriteHlsManifest(upstream.data, url);
            res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
            return res.send(rewritten);
        }

        // Segment — pipe directly, never buffer in memory
        const upstream = await axios.get(url, {
            headers: {
                ...streamHeaders(url),
                ...(req.headers.range ? { 'Range': req.headers.range } : {}),
            },
            responseType: 'stream',
            timeout: 30000,
        });

        res.setHeader('Content-Type', upstream.headers['content-type'] || 'video/MP2T');
        if (upstream.headers['content-length']) res.setHeader('Content-Length', upstream.headers['content-length']);
        if (upstream.headers['content-range']) res.setHeader('Content-Range', upstream.headers['content-range']);
        res.status(upstream.status);
        upstream.data.pipe(res);
    } catch (e) {
        if (!res.headersSent) res.status(502).send(e.message);
    }
});

// Subtitle proxy — fetches SRT/VTT, normalizes to WebVTT, serves to browser and AVPlayer
app.get('/proxy/subtitle', async (req, res) => {
    const raw = req.query.url;
    if (!raw) return res.status(400).send('Missing url');
    const url = decodeURIComponent(raw);
    const forHls = req.query.hls === '1';

    if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return res.status(400).send('WEBVTT\n\nNOTE invalid subtitle url');
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');

    try {
        const { data } = await axios.get(url, {
            headers: { ...(url.startsWith('https://natsuki.hls.lol/') ? vidoraHeaders : lookmovieHeaders), 'Accept': 'text/vtt, text/plain, */*' },
            responseType: 'text',
            timeout: 15000,
        });

        res.send(normalizeToVtt(data, { forHls }));
    } catch (e) {
        const status = e.response?.status || 'no-response';
        const msg = e.message || 'unknown error';
        console.error(`[proxy/subtitle] failed: ${status} — ${msg} — url: ${url}`);
        res.status(502).send(`WEBVTT\n\nNOTE subtitle fetch failed: ${status} ${msg}`);
    }
});

// One OpenSubtitles file (srt) → WebVTT, cached in lib/opensubtitles.js.
// /server/cdn lists these as track URLs; /proxy/subtitle wraps them like any
// other upstream file.
app.get('/os-subs/:fileId', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    try {
        if (!/^\d{1,12}$/.test(req.params.fileId)) return res.status(400).send('WEBVTT\n\nNOTE invalid file id');
        res.send(normalizeToVtt(await osSubtitleText(req.params.fileId)));
    } catch (e) {
        console.error(`[os-subs] ${req.params.fileId}: ${e.message}`);
        if (!res.headersSent) res.status(502).send(`WEBVTT\n\nNOTE OpenSubtitles fetch failed: ${e.message}`);
    }
});

// Returns a minimal HLS media playlist for a single subtitle file.
// iOS AVPlayer references this from #EXT-X-MEDIA in the master manifest.
app.get('/proxy/subtitle-playlist', (req, res) => {
    const raw = req.query.url;
    if (!raw) return res.status(400).send('Missing url');
    const url = decodeURIComponent(raw);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    // hls=1 tells /proxy/subtitle to include X-TIMESTAMP-MAP for AVPlayer sync
    const proxied = `https://ghb.mnkjoshi.ca/proxy/subtitle?url=${encodeURIComponent(url)}&hls=1`;
    res.send([
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:86400',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXTINF:86400.000,',
        proxied,
        '#EXT-X-ENDLIST',
    ].join('\n'));
});

// Master HLS manifest rewriter that injects subtitle tracks.
// Used by iOS Safari so AVPlayer sees subtitles in native fullscreen.
app.get('/proxy/hls-with-subs', async (req, res) => {
    const raw = req.query.url;
    const rawSubs = req.query.subs;
    if (!raw) return res.status(400).send('Missing url');
    const url = decodeURIComponent(raw);
    let subs = [];
    if (req.query.subsKey) {
        // A curated list cached by /server/lookmovie (lost on restart: the
        // stream still plays, just without subtitles until it's reloaded).
        subs = subsCache.get(String(req.query.subsKey))?.subs || [];
    } else {
        try { subs = JSON.parse(decodeURIComponent(rawSubs || '[]')); } catch {}
    }

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');

    try {
        const upstream = await axios.get(url, {
            headers: streamHeaders(url),
            responseType: 'text',
            timeout: 15000,
        });
        const base = url.substring(0, url.lastIndexOf('/') + 1);

        // Build #EXT-X-MEDIA lines for each subtitle track
        const subMediaLines = subs
            .filter(sub => { const u = String(sub.file || sub.url || ''); return u.startsWith('/') || u.startsWith('http'); })
            .map((sub, i) => {
                const rawSub = String(sub.file || sub.url || '');
                const absSubUrl = rawSub.startsWith('http') ? rawSub : `https://www.lookmovie2.to${rawSub}`;
                const playlistUri = `https://ghb.mnkjoshi.ca/proxy/subtitle-playlist?url=${encodeURIComponent(absSubUrl)}`;
                const name = (sub.language || sub.lang || `Track ${i + 1}`).replace(/"/g, "'");
                const lang = sub.lang && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(sub.lang) ? sub.lang : hlsLanguageCode(sub, i);
                return `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${name}",DEFAULT=${i === 0 ? 'YES' : 'NO'},AUTOSELECT=${i === 0 ? 'YES' : 'NO'},FORCED=NO,URI="${playlistUri}",LANGUAGE="${lang}"`;
            });

        // Rewrite segment/variant URLs and add SUBTITLES attr to STREAM-INF lines
        const lines = upstream.data.split('\n');
        const rewritten = [];
        for (const line of lines) {
            const t = line.trim();
            if (!t) { rewritten.push(line); continue; }
            if (t.startsWith('#EXT-X-STREAM-INF')) {
                rewritten.push(t.includes('SUBTITLES=') ? t : t + ',SUBTITLES="subs"');
            } else if (!t.startsWith('#')) {
                const abs = t.startsWith('http') ? t : base + t;
                rewritten.push(`/proxy/hls?url=${encodeURIComponent(abs)}`);
            } else {
                rewritten.push(line);
            }
        }

        // Insert #EXT-X-MEDIA lines right after #EXTM3U
        const extm3uIdx = rewritten.findIndex(l => l.trim().startsWith('#EXTM3U'));
        rewritten.splice(extm3uIdx >= 0 ? extm3uIdx + 1 : 0, 0, ...subMediaLines);

        res.send(rewritten.join('\n'));
    } catch (e) {
        if (!res.headersSent) res.status(502).send(e.message);
    }
});

// Resolve a playable Server 1 HLS stream (+ subtitles + a human title) for a
// content id / season / episode. Shared by the streaming endpoint and the
// download endpoint.
async function resolveLookmovieStream(id, season, episode, dbg) {
    const mediaType = id.startsWith('t') ? 'tv' : 'movie';
    const tmdbId    = id.slice(1);

    const info   = await GetInfo(id);
    const title  = info.title || info.name;
    const year   = new Date(info.release_date || info.first_air_date || '2000').getFullYear();
    dbg.push(`Content: "${title}" (${year}), mediaType: ${mediaType}, tmdbId: ${tmdbId}`);

    const imdbId = await getIMDBId(tmdbId, mediaType);
    dbg.push(`IMDB ID: ${imdbId}`);
    if (!imdbId) throw new Error('No IMDB ID found for this title');

    let item;
    if (mediaType === 'tv') {
        const show = await findLmscriptTitle(id, 'shows', imdbId, title, year, 'episodes', dbg);
        const epId = lmscriptEpisodeId(show.episodes, season || 1, episode || 1);
        if (!epId) throw new Error(`S${season || 1}E${episode || 1} not found on Server 1`);
        dbg.push(`Episode ID for S${season || 1}E${episode || 1}: ${epId}`);
        item = await fetchLmscriptJson(`${LMSCRIPT_API}/episodes/view?id=${epId}&expand=streams%2Cwatch-history%2Csubtitles`, dbg);
        if (!item) throw new Error('Server 1 episode did not load');
    } else {
        item = await findLmscriptTitle(id, 'movies', imdbId, title, year, 'streams,subtitles,watch-history', dbg);
    }

    const streamUrl = pickLmscriptStream(item.streams);
    if (!streamUrl) throw new Error('No stream URL on Server 1');
    return { streamUrl, subtitles: absolutizeSubtitles(item.subtitles), title, year, mediaType };
}

// Resolve a Server 2 (cdn.hls.lol) HLS stream + title for downloads. The
// record URL is direct-to-CDN and AES-128 encrypted with disguised segments;
// ffmpeg needs the vidora referer for the manifest, segments and key (see
// lib/vidora.js).
async function resolveCdnStream(id, season, episode) {
    const isTv = id.startsWith('t');
    const tmdbId = id.slice(1);
    const contentUrl = cdnContentUrl(tmdbId, isTv ? (season || 1) : null, isTv ? (episode || 1) : null);
    const az = await azHeaders(new URL(contentUrl).pathname);
    const record = (await axios.get(contentUrl, { headers: { ...vidoraHeaders, ...az }, timeout: 15000 })).data;
    const streamUrl = cdnStreamUrl(record);
    if (!streamUrl) throw new Error(record?.found === false ? 'Not on Server 2' : 'No stream from Server 2');
    return { streamUrl, title: record.title, mediaType: isTv ? 'tv' : 'movie' };
}

// Curated subtitle lists, keyed by subtitlesKey(), for iOS manifests
// (/proxy/hls-with-subs?subsKey=) — the full list no longer fits in a URL.
const SUBS_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const subsCache = new Map(); // key -> { subs, at }
function rememberSubtitles(subs) {
    const key = subtitlesKey(subs);
    subsCache.delete(key);
    subsCache.set(key, { subs, at: Date.now() });
    for (const [k, v] of subsCache) {
        if (subsCache.size <= 500 && Date.now() - v.at < SUBS_CACHE_TTL_MS) break;
        subsCache.delete(k);
    }
    return key;
}

// Server 2: cdn.hls.lol's HLS stream for a title, played through the HLS proxy
// like Server 1 (same response shape). Subtitles come from natsuki. Both expect a
// vidora.ac origin, so they're called here rather than from the browser.
// cdn.hls.lol also signs content records with per-session X-Az-* headers
// (lib/vidora.js); clients that don't pass its player validation get decoys.
const vidoraHeaders = {
    'User-Agent': lookmovieHeaders['User-Agent'],
    'Accept': '*/*',
    'Origin': 'https://vidora.ac',
    'Referer': 'https://vidora.ac/',
};

app.post('/server/cdn', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, id, season, episode, subLang } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");

    const dbg = [];
    try {
        const isTv = String(id || '').startsWith('t');
        const tmdbId = String(id || '').slice(1);
        if (!/^\d{1,12}$/.test(tmdbId)) throw new Error('Unknown title');
        const s = isTv ? (season || 1) : null;
        const e = isTv ? (episode || 1) : null;
        const contentUrl = cdnContentUrl(tmdbId, s, e);
        const [record, subsPayload, introsPayload, osSubs] = await Promise.all([
            azHeaders(new URL(contentUrl).pathname)
                .then(az => axios.get(contentUrl, { headers: { ...vidoraHeaders, ...az }, timeout: 15000 }))
                .then(r => r.data),
            axios.get(natsukiSubsUrl(tmdbId, s, e), { headers: vidoraHeaders, timeout: 15000 })
                .then(r => r.data)
                .catch(err => { dbg.push(`Subtitles unavailable: ${err?.response?.status || err.message}`); return null; }),
            axios.get(introsUrl(tmdbId, s, e), { timeout: 10000 })
                .then(r => r.data)
                .catch(() => null),
            // natsuki's catalog can map an id to the wrong program (it served a
            // Harry Potter baking special for the 2026 series); OpenSubtitles
            // searches by tmdb id and is only as stale as its community.
            osSearchTracks({ tmdbId, mediaType: isTv ? 'tv' : 'movie', season: s, episode: e, base: 'https://ghb.mnkjoshi.ca' })
                .then(tracks => { dbg.push(`OpenSubtitles: ${tracks.length} tracks`); return tracks; })
                .catch(err => { dbg.push(`OpenSubtitles unavailable: ${err.message}`); return []; }),
        ]);
        dbg.push(`Server 2 record: found=${record?.found}, type=${record?.type}, code=${record?.code ?? '-'}`);
        const streamUrl = cdnStreamUrl(record);
        if (!streamUrl) throw new Error(record?.found === false ? 'Not on Server 2' : 'No stream from Server 2');
        // natsuki first when it verifies (it fuzzy-matched its way to a
        // baking special for the 2026 Harry Potter series); Server 1's
        // per-episode tracks are the fallback for wrong or empty results.
        // OpenSubtitles stays labeled and dormant without an API key.
        let rawSubs = natsukiSubtitles(subsPayload);
        if (isTv && rawSubs.length && natsukiIsWrongShow(subsPayload, await tmdbEpisodeImdbId(tmdbId, s, e))) {
            dbg.push(`natsuki wrong program: ${subsPayload.imdbId} (${String(subsPayload.title || '').slice(0, 50)})`);
            rawSubs = [];
        }
        if (!rawSubs.length) {
            try {
                rawSubs = (await resolveLookmovieStream(id, season, episode, [])).subtitles || [];
                dbg.push(`Server 1 subtitles: ${rawSubs.length} tracks`);
            } catch (e2) { dbg.push(`Server 1 subtitle fallback failed: ${e2.message}`); }
        }
        const subtitles = [
            ...curateSubtitles(rawSubs, subLang || 'en'),
            ...curateSubtitles(osSubs, subLang || 'en')
                .map(t => ({ ...t, language: `${t.language} (OpenSubtitles)` })),
        ];
        const subsKey = subtitles.length ? rememberSubtitles(subtitles) : null;
        response.json({ success: true, url: streamUrl, subtitles, subsKey, intros: parseIntros(introsPayload), dbg });
    } catch (error) {
        logError(user, '/server/cdn', error).catch(() => {});
        dbg.push(`ERROR: ${error.message}`);
        response.status(200).json({ success: false, error: error.message, dbg });
    }
});

app.post('/server/lookmovie', async (request, response) => {
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "Content-Type");
    const { user, token, id, season, episode, subLang } = request.body;
    if (!await Authenticate(user, token)) return response.status(202).send("UNV");

    const dbg = [];
    try {
        const isTv = String(id || '').startsWith('t');
        const tmdbId = String(id || '').slice(1);
        const [{ streamUrl, subtitles: rawSubs }, introsPayload] = await Promise.all([
            resolveLookmovieStream(id, season, episode, dbg),
            axios.get(introsUrl(tmdbId, isTv ? (season || 1) : null, isTv ? (episode || 1) : null), { timeout: 10000 })
                .then(r => r.data)
                .catch(() => null),
        ]);
        // Hundreds of unordered tracks → one per language (a few for the
        // viewer's), the viewer's language first, real codes, unique labels.
        const subtitles = curateSubtitles(rawSubs, subLang || 'en');
        const subsKey = subtitles.length ? rememberSubtitles(subtitles) : null;
        response.json({ success: true, url: streamUrl, subtitles, subsKey, intros: parseIntros(introsPayload), dbg });
    } catch (error) {
        logError(user, '/server/lookmovie', error).catch(() => {});
        dbg.push(`ERROR: ${error.message}`);
        response.status(200).json({ success: false, error: error.message, dbg });
    }
});

// Download a movie/episode as MP4, in two steps so no single request has to
// outlast the remux (nginx gives up after 300s of silence, and a feature film
// can take longer than that):
//   POST /download/video/prepare — starts (or reports on) a background remux of
//        the stream into ~/video-cache/<key>.mp4 (server: 2 remuxes from
//        cdn.hls.lol, else from lmscript). Idempotent:
//        clients poll it until status is "ready".
//   GET  /download/video/file    — the finished file, with Range support so a
//        phone can resume. Query auth so it works as a plain link.
// Prepared files are kept for three days (long enough for a phone to fetch
// them) and then swept. GET /download/video keeps working for old clients by
// preparing and then sending in one request.
let activeVideoDownloads = 0;
const MAX_VIDEO_DOWNLOADS = 2;
const VIDEO_CACHE_DIR = process.env.VIDEO_CACHE_DIR || path.join(os.homedir(), 'video-cache');
fs.mkdirSync(VIDEO_CACHE_DIR, { recursive: true });
const videoJobs = new Map(); // key -> { status: 'preparing'|'error', error, promise }

const videoPaths = (key) => ({
    mp4: path.join(VIDEO_CACHE_DIR, `${key}.mp4`),
    meta: path.join(VIDEO_CACHE_DIR, `${key}.json`),
});

async function readPreparedVideo(key) {
    const { mp4, meta } = videoPaths(key);
    try {
        const [info, st] = await Promise.all([fs.promises.readFile(meta, 'utf8').then(JSON.parse), fs.promises.stat(mp4)]);
        return st.size > 0 ? { ...info, size: st.size, mp4 } : null;
    } catch {
        return null;
    }
}

// Remux HLS → a real MP4 file on disk (NOT a pipe). A fragmented/empty_moov
// MP4 streamed to stdout has no global duration, so players read one ~2s
// segment as the whole length (the "250 MB but 2 seconds" bug). Writing a
// seekable file lets +faststart lay down a correct moov with the real
// duration. Written to disk, not /tmp (RAM-backed on this server).
// The cdn.hls.lol HLS disguises its fMP4 segments as .jpg/.png URLs, and
// ffmpeg's HLS demuxer refuses segment extensions outside its allowlist, so
// Server 2 downloads go through yt-dlp: it fetches and decrypts the fragments
// itself and only hands ffmpeg local files to merge. yt-dlp's -f selector
// silently drops the master's separate audio rendition when merging, so video
// and audio are downloaded as two passes. 1080p cap; the 4K rendition runs
// ~8GB per film.
async function remuxViaYtDlp(streamUrl, part) {
    const hdrArgs = ['--no-playlist', '--no-warnings', '-N', '4',
        '--add-header', 'Referer: https://vidora.ac/',
        '--add-header', 'Origin: https://vidora.ac',
        '--user-agent', lookmovieHeaders['User-Agent']];
    const run = (args) => new Promise((resolve, reject) => {
        const proc = spawn(YT_DLP_BIN, args, { env: YT_ENV });
        let stderrTail = '';
        proc.stderr.on('data', d => { stderrTail = (stderrTail + d).slice(-2000); });
        const timer = setTimeout(() => proc.kill('SIGKILL'), 60 * 60 * 1000);
        proc.on('error', (e) => { clearTimeout(timer); reject(e); });
        proc.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) return resolve();
            reject(new Error(`yt-dlp exit ${code}: ${stderrTail.split('\n').slice(-2).join(' ')}`));
        });
    });
    const video = `${part}.video.mp4`;
    const audio = `${part}.audio.mp4`;
    try {
        await run([...hdrArgs, '-f', 'bv*[height<=1080]/b[height<=1080]', '-o', video, streamUrl]);
        // Titles that mux audio into the video segments have no separate
        // rendition; the video file is then already complete.
        const haveAudio = await run([...hdrArgs, '-f', 'ba', '-o', audio, streamUrl]).then(() => true, () => false);
        if (!haveAudio) {
            await fs.promises.rename(video, part);
            return;
        }
        await new Promise((resolve, reject) => {
            const ffmpeg = spawn('ffmpeg', ['-y', '-i', video, '-i', audio, '-c', 'copy', '-movflags', '+faststart', part]);
            let stderrTail = '';
            ffmpeg.stderr.on('data', d => { stderrTail = (stderrTail + d).slice(-2000); });
            const timer = setTimeout(() => ffmpeg.kill('SIGKILL'), 10 * 60 * 1000);
            ffmpeg.on('error', (e) => { clearTimeout(timer); reject(e); });
            ffmpeg.on('close', async (code) => {
                clearTimeout(timer);
                const size = await fs.promises.stat(part).then(s => s.size).catch(() => 0);
                if (code === 0 && size > 0) return resolve();
                reject(new Error(`merge ffmpeg exit ${code}: ${stderrTail.split('\n').slice(-2).join(' ')}`));
            });
        });
    } finally {
        await fs.promises.unlink(video).catch(() => {});
        await fs.promises.unlink(audio).catch(() => {});
    }
}

async function prepareVideo(key, id, season, episode, server) {
    const fromCdn = parseInt(server) === 2;
    const { streamUrl, title, mediaType } = fromCdn
        ? await resolveCdnStream(id, season, episode)
        : await resolveLookmovieStream(id, season, episode, []);
    const fileName = videoFileName(title, mediaType, season, episode);
    const { mp4, meta } = videoPaths(key);
    const part = path.join(VIDEO_CACHE_DIR, `.${key}-${Date.now()}.part.mp4`);
    console.log(`[download/video] ${key} → remuxing "${fileName}" (active=${activeVideoDownloads})`);
    try {
        if (fromCdn) {
            await remuxViaYtDlp(streamUrl, part);
        } else {
            await new Promise((resolve, reject) => {
                const ffmpeg = spawn('ffmpeg', [
                    '-y',
                    '-headers', `Referer: https://www.lookmovie2.to/\r\nUser-Agent: ${lookmovieHeaders['User-Agent']}\r\n`,
                    '-fflags', '+genpts',
                    '-i', streamUrl,
                    '-c', 'copy',
                    '-bsf:a', 'aac_adtstoasc',
                    '-movflags', '+faststart',
                    '-f', 'mp4',
                    part,
                ]);
                let stderrTail = '';
                ffmpeg.stderr.on('data', d => { stderrTail = (stderrTail + d).slice(-2000); });
                const timer = setTimeout(() => ffmpeg.kill('SIGKILL'), 60 * 60 * 1000);
                ffmpeg.on('error', (e) => { clearTimeout(timer); reject(e); });
                ffmpeg.on('close', async (code) => {
                    clearTimeout(timer);
                    const size = await fs.promises.stat(part).then(s => s.size).catch(() => 0);
                    if (code === 0 && size > 0) return resolve();
                    reject(new Error(`ffmpeg exit ${code}: ${stderrTail.split('\n').slice(-2).join(' ')}`));
                });
            });
        }
        await fs.promises.writeFile(meta, JSON.stringify({ fileName, title, mediaType }));
        await fs.promises.rename(part, mp4);
        console.log(`[download/video] ready "${fileName}"`);
    } finally {
        fs.unlink(part, () => {});
        // A failed yt-dlp run leaves fragment sidecars next to the part file;
        // they all share its ".<key>-<ts>" prefix.
        fs.promises.readdir(VIDEO_CACHE_DIR)
            .then(entries => entries
                .filter(e => e.startsWith(`.${key}-`))
                .forEach(e => fs.unlink(path.join(VIDEO_CACHE_DIR, e), () => {})))
            .catch(() => {});
    }
}

// Returns { status: 'ready'|'preparing'|'busy'|'error', ... } and starts work
// if needed.
async function videoStatus(key, id, season, episode, server) {
    const ready = await readPreparedVideo(key);
    if (ready) return { status: 'ready', fileName: ready.fileName, size: ready.size };
    const job = videoJobs.get(key);
    if (job) return job.status === 'error' ? { status: 'error', error: job.error } : { status: 'preparing' };
    if (activeVideoDownloads >= MAX_VIDEO_DOWNLOADS) return { status: 'busy' };
    activeVideoDownloads++;
    const entry = { status: 'preparing' };
    entry.promise = prepareVideo(key, id, season, episode, server)
        .then(() => videoJobs.delete(key))
        .catch((e) => {
            console.error(`[download/video] ${key} failed:`, e.message);
            entry.status = 'error';
            entry.error = 'Could not prepare this video.';
            setTimeout(() => videoJobs.delete(key), 60 * 1000); // allow a retry soon
        })
        .finally(() => { activeVideoDownloads--; });
    videoJobs.set(key, entry);
    return { status: 'preparing' };
}

app.post('/download/video/prepare', async (request, response) => {
    const { user, token, id, season, episode, server } = request.body;
    if (!await Authenticate(user, token)) return response.status(401).json({ error: 'Unauthorized' });
    const key = videoCacheKey(id, season, episode, server);
    if (!key) return response.status(400).json({ error: 'Invalid title' });
    try {
        response.json(await videoStatus(key, id, season, episode, server));
    } catch (e) {
        logError(user, '/download/video/prepare', e).catch(() => {});
        response.status(500).json({ status: 'error', error: 'Could not prepare this video.' });
    }
});

app.get('/download/video/file', async (request, response) => {
    const { user, token, id, season, episode, server } = request.query;
    if (!await Authenticate(user, token)) return response.status(401).send('Unauthorized');
    const key = videoCacheKey(id, season, episode, server);
    if (!key) return response.status(400).send('Invalid title');
    const ready = await readPreparedVideo(key);
    if (!ready) return response.status(404).send('Not prepared yet');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(ready.fileName)}`);
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range');
    response.sendFile(ready.mp4, { headers: { 'Content-Type': 'video/mp4' } });
});

app.get('/download/video', async (request, response) => {
    const { user, token, id, season, episode, server } = request.query;
    if (!await Authenticate(user, token)) return response.status(401).send('Unauthorized');
    const key = videoCacheKey(id, season, episode, server);
    if (!key) return response.status(400).send('Missing id');
    let st = await videoStatus(key, id, season, episode, server);
    if (st.status === 'busy') {
        response.setHeader('Retry-After', '30');
        return response.status(503).send('Server is preparing other downloads — please try again in a moment.');
    }
    if (st.status === 'preparing') {
        await videoJobs.get(key)?.promise;
        st = await videoStatus(key, id, season, episode, server);
    }
    const ready = await readPreparedVideo(key);
    if (!ready) return response.status(502).send(st.error || 'Could not prepare the video.');
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(ready.fileName)}`);
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.sendFile(ready.mp4, { headers: { 'Content-Type': 'video/mp4' } });
});

// Sweep prepared videos older than the TTL (and orphaned .part files).
async function sweepVideoCache() {
    try {
        const now = Date.now();
        for (const name of await fs.promises.readdir(VIDEO_CACHE_DIR)) {
            const file = path.join(VIDEO_CACHE_DIR, name);
            const st = await fs.promises.stat(file).catch(() => null);
            if (!st) continue;
            const key = name.replace(/\.(mp4|json)$/, '');
            if (name.endsWith('.part.mp4') ? now - st.mtimeMs > 2 * 60 * 60 * 1000 : (isExpiredVideo(st.mtimeMs, now) && !videoJobs.has(key))) {
                await fs.promises.unlink(file).catch(() => {});
            }
        }
    } catch (e) {
        logError('system', 'video-cache-sweep', e).catch(() => {});
    }
}
sweepVideoCache();
setInterval(sweepVideoCache, 6 * 60 * 60 * 1000);

// ─────────────────────────────────────────────────────────────────────────────

async function searchTMDBByTitle(title, year, type) {
    const endpoint = type === 'tv' ? 'tv' : 'movie';
    const yearParam = type === 'tv' ? 'first_air_date_year' : 'year';
    try {
        const r1 = await axios.get(
            `https://api.themoviedb.org/3/search/${endpoint}?api_key=${process.env.TMDB_Credentials}&query=${encodeURIComponent(title)}&${yearParam}=${year}`
        );
        if (r1.data.results?.length) return { id: r1.data.results[0].id, type };
        // Fallback without year constraint
        const r2 = await axios.get(
            `https://api.themoviedb.org/3/search/${endpoint}?api_key=${process.env.TMDB_Credentials}&query=${encodeURIComponent(title)}`
        );
        if (r2.data.results?.length) return { id: r2.data.results[0].id, type };
    } catch {}
    return null;
}

async function getRecommendationsWithRetry(contentList, mode, maxRetries = 2) {
    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
        try {
            return await getRecommendations(contentList, mode);
        } catch (e) {
            if (e?.response?.status === 503 && attempt <= maxRetries) {
                console.log(`[getRecommendations:${mode}] 503, retry ${attempt}/${maxRetries}…`);
                await new Promise(r => setTimeout(r, 1500 * attempt));
            } else {
                throw e;
            }
        }
    }
}

async function getRecommendations(contentList, mode) {
    if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY not configured');

    const items = contentList.slice(0, 20).map(item => {
        const title = item.name || item.title || 'Unknown';
        const type = item.media_type === 'tv' ? 'TV Show' : 'Movie';
        const overview = item.overview ? item.overview.slice(0, 120) : '';
        return `- "${title}" (${type}${overview ? ` — ${overview}` : ''})`;
    }).join('\n');

    const modeDesc = mode === 'lifetime'
        ? "the user's all-time favourites and watch history (weight the bookmarks heavily)"
        : "the user's 5 most recently watched titles (match their current viewing mood)";

    const prompt = `You are a movie and TV show recommendation engine. Here are ${modeDesc}:\n\n${items}\n\nRecommend exactly 10 movies or TV shows they would enjoy that are NOT already in the list above. Include a variety of genres and types.\nReturn ONLY a raw JSON array with no markdown, no explanation, no code fences:\n[{"title":"Title 1","year":2021,"type":"movie"},{"title":"Title 2","year":2019,"type":"tv"},...]`;

    const resp = await axios.post(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${process.env.GEMINI_API_KEY}`,
        { contents: [{ parts: [{ text: prompt }] }] }
    );

    console.log(`[getRecommendations:${mode}] HTTP ${resp.status} | finish:`, resp.data?.candidates?.[0]?.finishReason);
    const text = resp.data.candidates[0].content.parts[0].text.trim();
    console.log(`[getRecommendations:${mode}] raw text:`, text.slice(0, 300));
    const match = text.match(/\[[\s\S]*\]/);  // greedy — captures full array including nested brackets
    if (!match) throw new Error('No JSON array found in Gemini response');
    return JSON.parse(match[0]);
}

// Extract YouTube stream URL without downloading — browser fetches + converts client-side
// yt-dlp for the music endpoints. Paths resolve under the service user's
// home — the old box ran as root with its tools in /root, which the current
// non-root service can't even traverse (spawn then fails with EACCES).
// YouTube extraction in newer yt-dlp needs a JS runtime (Deno); per-user
// installs land in ~/.deno/bin, pip --user installs in ~/.local/bin.
const YT_DLP_BIN = process.env.YT_DLP_BIN || 'yt-dlp';
const YT_COOKIES = process.env.YT_COOKIES || path.join(os.homedir(), 'yt_cookies.txt');
const YT_ENV = {
    ...process.env,
    PATH: [
        path.join(os.homedir(), '.deno', 'bin'),
        path.join(os.homedir(), '.local', 'bin'),
        '/usr/local/bin',
        process.env.PATH,
    ].filter(Boolean).join(':'),
};

// yt-dlp reads AND rewrites the cookie jar, so only pass it when it's both;
// a missing or root-owned file makes yt-dlp fail outright, and search works
// without cookies.
function ytCookieArgs() {
    try {
        fs.accessSync(YT_COOKIES, fs.constants.R_OK | fs.constants.W_OK);
        return ['--cookies', YT_COOKIES];
    } catch {
        return [];
    }
}

function runYtDlp(args, timeout) {
    return execFileAsync(YT_DLP_BIN, [...ytCookieArgs(), ...args], {
        timeout, env: YT_ENV, maxBuffer: 10 * 1024 * 1024,
    });
}

// ── yt-dlp upkeep ───────────────────────────────────────────────────────────
// YouTube changes often enough that an old yt-dlp stops working. The server
// keeps its own copy in ~/.local/bin (searched before /usr/local/bin, so no
// sudo needed): downloaded from the official releases if missing, then
// `yt-dlp -U` shortly after startup, once a day, and straight after a failure
// that looks like an out-of-date yt-dlp (at most hourly). An explicit
// YT_DLP_BIN in the environment is left alone.
const MANAGED_YT_DLP = path.join(os.homedir(), '.local', 'bin', 'yt-dlp');
const ytUpkeep = { version: null, lastCheck: 0, lastUpdate: 0, lastAutoUpdate: 0, error: null, running: false };

async function ytDlpVersion() {
    try {
        return (await execFileAsync(YT_DLP_BIN, ['--version'], { env: YT_ENV, timeout: 15000 })).stdout.trim();
    } catch {
        return null;
    }
}

async function updateYtDlp(reason) {
    const asset = ytDlpAssetName(process.platform, process.arch);
    if (ytUpkeep.running || process.env.YT_DLP_BIN || !asset) return ytUpkeep;
    ytUpkeep.running = true;
    const before = await ytDlpVersion();
    try {
        if (!fs.existsSync(MANAGED_YT_DLP)) {
            await fs.promises.mkdir(path.dirname(MANAGED_YT_DLP), { recursive: true });
            const tmp = `${MANAGED_YT_DLP}.${Date.now()}.part`;
            const r = await axios.get(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`,
                { responseType: 'stream', timeout: 180000, maxRedirects: 5 });
            await streamPipeline(r.data, fs.createWriteStream(tmp, { mode: 0o755 }));
            await fs.promises.rename(tmp, MANAGED_YT_DLP);
        } else {
            await execFileAsync(MANAGED_YT_DLP, ['-U'], { env: YT_ENV, timeout: 180000 });
        }
        ytUpkeep.version = await ytDlpVersion();
        ytUpkeep.lastUpdate = Date.now();
        ytUpkeep.error = null;
        if (ytUpkeep.version && ytUpkeep.version !== before) {
            console.log(`[yt-dlp] ${before || 'none'} → ${ytUpkeep.version} (${reason})`);
            adminAlert('server', 'server', `yt-dlp updated ${before || '(none)'} → ${ytUpkeep.version} (${reason})`, { includeAdmin: true }).catch(() => {});
        }
    } catch (e) {
        ytUpkeep.error = String(e?.stderr || e?.message || e).trim().split('\n').pop().slice(0, 300);
        console.error('[yt-dlp] update failed:', ytUpkeep.error);
    } finally {
        ytUpkeep.running = false;
        ytUpkeep.lastCheck = Date.now();
    }
    return ytUpkeep;
}
setTimeout(() => updateYtDlp('startup'), 20000);
setInterval(() => updateYtDlp('daily check'), 24 * 3600 * 1000);

function maybeUpdateAfterFailure(e) {
    if (classifyYtError(`${e?.stderr || ''} ${e?.message || ''}`) !== 'outdated') return;
    if (Date.now() - ytUpkeep.lastAutoUpdate < 3600 * 1000) return;
    ytUpkeep.lastAutoUpdate = Date.now();
    updateYtDlp('after a failed download').catch(() => {});
}

// ENOENT/EACCES from spawn means yt-dlp can't be run at all — retrying won't
// help, so say so instead of "try again".
function ytFailure(e, fallback) {
    maybeUpdateAfterFailure(e);
    if (e?.code === 'ENOENT' || e?.code === 'EACCES') {
        return { status: 503, error: "Music tools aren't set up on the server (yt-dlp can't be run)." };
    }
    // YouTube's bot wall for datacenter IPs — a retry won't get past it.
    if (/confirm you.?re not a bot|LOGIN_REQUIRED/i.test(`${e?.stderr || ''} ${e?.message || ''}`)) {
        return { status: 503, error: "YouTube is blocking downloads from the server right now (bot check)." };
    }
    return { status: 500, error: fallback };
}

// Song lookup for the music page: official songs first, then ranked YouTube
// matches for a free-text query. The query is passed to yt-dlp as its own
// argv entry via execFile — never
// interpolated into a shell string. Recent results are cached briefly since
// a search costs a few seconds of yt-dlp time.
const musicSearchCache = new Map(); // query -> { ts, results }
const MUSIC_SEARCH_TTL_MS = 10 * 60 * 1000;

// youtubei.js: one session for the whole server (created on first use, and
// again after a failure in case it went stale). Its parser warnings about
// unfamiliar page parts are noise for us.
YoutubeiLog.setLevel(YoutubeiLog.Level.ERROR);
let innertubeSession = null;
function getInnertube() {
    if (!innertubeSession) {
        innertubeSession = Innertube.create({ retrieve_player: false }).catch((e) => { innertubeSession = null; throw e; });
    }
    return innertubeSession;
}
const withTimeout = (promise, ms) => Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)),
]);

// Two searches in parallel: YouTube Music's Songs section returns the
// artist's official catalog tracks (plain YouTube search is dominated by fan
// lyric uploads), and regular YouTube covers everything else (live versions,
// remixes, non-catalog uploads).
async function searchWithInnertube(q) {
    const yt = await withTimeout(getInnertube(), 8000);
    const [songsRun, videosRun] = await Promise.allSettled([
        withTimeout(yt.music.search(q, { type: 'song' }), 8000),
        withTimeout(yt.search(q, { type: 'video' }), 8000),
    ]);
    if (songsRun.status === 'rejected' && videosRun.status === 'rejected') throw videosRun.reason;
    const songs = songsRun.status === 'fulfilled' ? mapMusicSongs(songsRun.value?.songs?.contents) : [];
    const videos = videosRun.status === 'fulfilled' ? rankYouTubeResults(mapVideos(videosRun.value?.videos), q) : [];
    if (!songs.length && !videos.length) throw new Error('youtubei.js returned no results');
    return { songs, videos };
}

// The previous way, kept as a fallback: two yt-dlp runs, then oEmbed for the
// artist of each official song (yt-dlp's song entries carry only id + title).
async function searchWithYtDlp(q) {
    const [songsRun, videosRun] = await Promise.allSettled([
        runYtDlp(['--flat-playlist', '--playlist-end', '5', '--dump-json', '--no-warnings',
            `https://music.youtube.com/search?q=${encodeURIComponent(q)}#songs`], 25000),
        runYtDlp(['--flat-playlist', '--dump-json', '--no-warnings', `ytsearch8:${q}`], 25000),
    ]);
    if (songsRun.status === 'rejected' && videosRun.status === 'rejected') throw videosRun.reason;
    const songs = songsRun.status === 'fulfilled'
        ? parseYtSearchOutput(songsRun.value.stdout, { official: true })
        : [];
    const videos = videosRun.status === 'fulfilled'
        ? rankYouTubeResults(parseYtSearchOutput(videosRun.value.stdout), q)
        : [];
    await Promise.all(songs.map(async (s) => {
        try {
            const r = await axios.get('https://www.youtube.com/oembed', {
                params: { url: s.url, format: 'json' }, timeout: 4000,
            });
            s.channel = artistFromOembedAuthor(r.data?.author_name);
        } catch { /* artist stays unknown; the result is still official */ }
    }));
    return { songs, videos };
}

app.post('/music/search', async (req, res) => {
    const { user, token, query } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const q = sanitizeSearchQuery(query);
    if (!q) return res.status(400).json({ error: 'Enter something to search for' });

    const cacheKey = q.toLowerCase();
    const cached = musicSearchCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < MUSIC_SEARCH_TTL_MS) return res.json({ results: cached.results });

    try {
        let found;
        try {
            found = await searchWithInnertube(q);
        } catch (e) {
            console.error('[music/search] youtubei.js failed, using yt-dlp:', String(e?.message).split('\n')[0]);
            innertubeSession = null;
            found = await searchWithYtDlp(q);
        }
        const results = mergeSearchResults(filterRelevantSongs(found.songs, q), found.videos);
        if (musicSearchCache.size >= 200) musicSearchCache.delete(musicSearchCache.keys().next().value);
        musicSearchCache.set(cacheKey, { ts: Date.now(), results });
        res.json({ results });
    } catch (e) {
        console.error('[music/search] failed:', e.message.split('\n')[0]);
        logError(user, '/music/search', e).catch(() => {});
        const f = ytFailure(e, 'Search failed. Try again in a moment.');
        res.status(f.status).json({ error: f.error });
    }
});

// ── Music recommendations (power users only) ────────────────────────────────
// users/{u}/musicRecCache = { items: JSON { favourites, recent, because }, ts, inputKey }
// Gemini suggests songs from the user's most-played and recent listening;
// each is then found on YouTube Music. Rebuilt at most once a day, in the
// background — requests always get the cached list straight away.
const musicRecsInFlight = new Set();
const musicRecsLastFailure = new Map();   // user -> time; don't hammer Gemini after an error
const MUSIC_RECS_RETRY_MS = 60 * 60 * 1000;

async function askGeminiForSongs(prompt, maxRetries = 2) {
    for (let attempt = 1; ; attempt++) {
        try {
            const resp = await axios.post(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${process.env.GEMINI_API_KEY}`,
                { contents: [{ parts: [{ text: prompt }] }] },
                { timeout: 60000 },
            );
            return resp.data.candidates[0].content.parts[0].text;
        } catch (e) {
            if (e?.response?.status !== 503 || attempt > maxRetries) throw e;
            await new Promise(r => setTimeout(r, 1500 * attempt));
        }
    }
}

// A suggested { title, artist } → the matching official song on YouTube Music.
async function resolveRecSong({ title, artist }) {
    const q = sanitizeSearchQuery(`${artist} ${title}`);
    if (!q) return null;
    try {
        const yt = await withTimeout(getInnertube(), 8000);
        const [hit] = mapMusicSongs((await withTimeout(yt.music.search(q, { type: 'song' }), 8000))?.songs?.contents, 1);
        if (hit) return { videoId: hit.videoId, title: hit.title || title, artist };
    } catch { /* fall back to yt-dlp below */ }
    try {
        const { stdout } = await runYtDlp(['--flat-playlist', '--playlist-end', '1', '--dump-json', '--no-warnings',
            `https://music.youtube.com/search?q=${encodeURIComponent(q)}#songs`], 20000);
        const [hit] = parseYtSearchOutput(stdout, { official: true });
        return hit ? { videoId: hit.videoId, title: hit.title || title, artist } : null;
    } catch {
        return null;
    }
}

// Runs fn over items, `limit` at a time (yt-dlp searches are heavy).
async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
    }));
    return out;
}

async function refreshMusicRecs(user, listens, library) {
    if (musicRecsInFlight.has(user)) return;
    if (Date.now() - (musicRecsLastFailure.get(user) || 0) < MUSIC_RECS_RETRY_MS) return;
    musicRecsInFlight.add(user);
    try {
        const db = admin.database();
        const seeds = pickMusicSeeds(listens, library);
        // Never recommend something they already have or have played.
        const knownIds = new Set([...Object.keys(library), ...Object.keys(listens || {})]);
        const known = new Set([...Object.values(library), ...Object.values(listens || {})].map(x => songKey(x?.title, x?.artist)));

        const picks = parseMusicRecResponse(await askGeminiForSongs(buildMusicRecPrompt(seeds)), known);
        const resolve = async (list) => (await mapLimit(list, 3, resolveRecSong))
            .filter(song => song && !knownIds.has(song.videoId) && knownIds.add(song.videoId));
        const favourites = await resolve(picks.favourites);
        const recent = await resolve(picks.recent);
        if (!favourites.length && !recent.length) throw new Error('No recommendations resolved');

        const top = seeds.top[0];
        const items = { favourites, recent, because: top ? { title: top.title, artist: top.artist } : null };
        await db.ref(`users/${user}/musicRecCache`).set({ items: JSON.stringify(items), ts: Date.now(), inputKey: seeds.key });
        musicRecsLastFailure.delete(user);
    } catch (e) {
        musicRecsLastFailure.set(user, Date.now());
        console.error('[music/recommendations] refresh failed:', e.message);
        logError(user, '/music/recommendations refresh', e).catch(() => {});
    } finally {
        musicRecsInFlight.delete(user);
    }
}

app.post('/music/recommendations', async (req, res) => {
    const { user, token } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const db = admin.database();
        const [listensSnap, librarySnap] = await Promise.all([
            db.ref(`users/${user}/music_listens`).once('value'),
            db.ref(`users/${user}/songs`).once('value'),
        ]);
        const listens = listensSnap.val();
        const library = librarySnap.val() || {};
        const reason = musicPowerUserReason(listens, library);
        if (!reason) return res.json({ eligible: false });
        // First time qualifying: note it and tell the admin.
        const flagRef = db.ref(`users/${user}/musicPowerUserAt`);
        if (!(await flagRef.once('value')).exists()) {
            await flagRef.set(Date.now());
            adminAlert('power_user', user, `${user} became a music power user (${reason === 'library' ? `${Object.keys(library).length} songs in their library` : 'listening time'})`).catch(() => {});
        }
        const cache = (await db.ref(`users/${user}/musicRecCache`).once('value')).val();
        let items = null;
        try { items = cache?.items ? JSON.parse(cache.items) : null; } catch { /* rebuilt below */ }
        const stale = !items || musicRecsNeedRefresh(cache, Date.now());
        if (stale && process.env.GEMINI_API_KEY) refreshMusicRecs(user, listens, library);
        res.json({
            eligible: true,
            favourites: items?.favourites || [],
            recent: items?.recent || [],
            because: items?.because || null,
            building: !items && musicRecsInFlight.has(user),
        });
    } catch (e) {
        logError(user, '/music/recommendations', e).catch(() => {});
        res.json({ eligible: false });
    }
});

app.post('/music/url', async (req, res) => {
    const { user, token, url } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });

    if (!url || !/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(url)) {
        return res.status(400).json({ error: 'Invalid YouTube URL' });
    }

    const videoId = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/)?.[1];
    if (!videoId) return res.status(400).json({ error: 'Could not extract video ID from URL' });

    console.log(`[music/url] extracting: ${videoId}`);

    try {
        const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
        const { stdout } = await runYtDlp(
            ['--no-playlist', '-f', 'bestaudio[ext=webm]/bestaudio', '--print', '%(title)s', '--print', '%(url)s', ytUrl],
            30000
        );
        const lines = stdout.trim().split('\n');
        const streamUrl = lines.pop();
        const title = lines.join(' ').replace(/[/\\?%*:|"<>]/g, '-') || videoId;
        if (!streamUrl?.startsWith('http')) throw new Error('No stream URL returned');
        console.log(`[music/url] ok: "${title}"`);
        return res.json({ streamUrl, title, ext: 'webm' });
    } catch (e) {
        console.error('[music/url] failed:', e.message.split('\n')[0]);
        logError(user, '/music/url', e).catch(() => {});
        const f = ytFailure(e, 'Failed to extract stream URL. Try again in a moment.');
        res.status(f.status).json({ error: f.error });
    }
});

// ── Music downloads + My Songs ──────────────────────────────────────────────
// Every finished MP3 is cached on disk by video id (plus a .json of its
// tags), so re-downloads and "Download all" never go back to YouTube, which
// bot-checks this server's IP. Each user's list lives at
// users/{u}/songs/{videoId}; downloading a song adds it automatically.
const MUSIC_CACHE_DIR = process.env.MUSIC_CACHE_DIR || path.join(os.homedir(), 'music-cache');
fs.mkdirSync(MUSIC_CACHE_DIR, { recursive: true });
const musicEncodesInFlight = new Map(); // videoId -> Promise (dedupes concurrent encodes)

const cachedMp3Path = (videoId) => path.join(MUSIC_CACHE_DIR, `${videoId}.mp3`);
const cachedTagsPath = (videoId) => path.join(MUSIC_CACHE_DIR, `${videoId}.json`);
const thumbnailFor = (videoId) => `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

async function readCachedSong(videoId) {
    try {
        const [tags, stat] = await Promise.all([
            fs.promises.readFile(cachedTagsPath(videoId), 'utf8').then(JSON.parse),
            fs.promises.stat(cachedMp3Path(videoId)),
        ]);
        return stat.size > 0 ? { tags, size: stat.size, mp3: cachedMp3Path(videoId) } : null;
    } catch {
        return null;
    }
}

// yt-dlp fetches the audio (only it can: for a signed-in session YouTube 403s
// the raw stream URL elsewhere) and pipes it to ffmpeg, which encodes into a
// real file — the ID3 cover and Xing duration frame are finalised by seeking
// back, which a pipe can't do (see buildMp3FfmpegArgs).
// Cover art for a song, best-effort: false just means no picture.
async function fetchCover(videoId, coverPath) {
    for (const src of coverCandidates(videoId)) {
        try {
            const img = await axios.get(src, { responseType: 'arraybuffer', timeout: 6000, maxContentLength: 5 * 1024 * 1024 });
            if (!String(img.headers['content-type'] || '').startsWith('image/')) continue;
            await fs.promises.writeFile(coverPath, img.data);
            return true;
        } catch { /* 404 (no maxres thumbnail) → try the next one */ }
    }
    return false;
}

function runFfmpeg(args) {
    return execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { env: YT_ENV, timeout: 60000 });
}

// One yt-dlp run does both jobs: it writes the song's details to a file and
// streams the audio straight into ffmpeg (YouTube is only looked up once —
// the slow part). The cover downloads at the same time. Tags and cover are
// then added by a copy pass that doesn't re-encode (well under a second).
async function encodeSongToCache(videoId) {
    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
    console.log(`[music/download] ${videoId}`);
    const stamp = `${videoId}-${Date.now()}`;
    const metaPath = path.join(os.tmpdir(), `gh-meta-${stamp}.json`);
    const coverPath = path.join(os.tmpdir(), `gh-cover-${stamp}.jpg`);
    const rawPath = path.join(MUSIC_CACHE_DIR, `.${stamp}.raw.mp3`);
    const partPath = path.join(MUSIC_CACHE_DIR, `.${stamp}.part.mp3`);
    const coverReady = fetchCover(videoId, coverPath);
    try {
        await new Promise((resolve, reject) => {
            const dl = spawn(YT_DLP_BIN, [...ytCookieArgs(), '--no-playlist', '-f', 'bestaudio[ext=webm]/bestaudio',
                '--no-simulate', '--print-to-file', '%(.{title,track,artist,artists,uploader,album,release_year,upload_date})j', metaPath,
                '-o', '-', '--quiet', '--no-warnings', ytUrl], { env: YT_ENV });
            const ffmpeg = spawn('ffmpeg', buildMp3EncodeArgs(rawPath), { env: YT_ENV });
            let dlErr = '';
            dl.stderr.on('data', d => { dlErr = (dlErr + d).slice(-4000); });
            ffmpeg.stderr.on('data', () => {});
            dl.stdout.pipe(ffmpeg.stdin);
            ffmpeg.stdin.on('error', () => {}); // EPIPE when ffmpeg exits first
            const kill = () => { dl.kill('SIGKILL'); ffmpeg.kill('SIGKILL'); };
            const timer = setTimeout(kill, 10 * 60 * 1000);
            dl.on('error', e => { kill(); reject(e); });
            ffmpeg.on('error', e => { kill(); reject(e); });
            ffmpeg.on('close', async code => {
                clearTimeout(timer);
                const size = await fs.promises.stat(rawPath).then(s => s.size).catch(() => 0);
                if (code === 0 && size > 0) return resolve();
                reject(Object.assign(new Error(dlErr.trim().split('\n').pop() || `ffmpeg exited with code ${code}`), { stderr: dlErr }));
            });
        });

        let info = {};
        try { info = JSON.parse((await fs.promises.readFile(metaPath, 'utf8')).trim().split('\n').pop()); } catch { /* tags fall back to the id */ }
        const tags = buildTrackTags(info, videoId);
        const haveCover = await coverReady;
        try {
            await runFfmpeg(buildMp3FfmpegArgs(tags, haveCover ? coverPath : null, partPath, { input: rawPath, copyAudio: true }));
        } catch {
            // A bad cover image shouldn't cost the song: tag it without one.
            await runFfmpeg(buildMp3FfmpegArgs(tags, null, partPath, { input: rawPath, copyAudio: true }));
        }
        console.log(`[music/download] done: "${tags.fileName}" by ${tags.artist}${haveCover ? ' (with cover)' : ''}`);
        await fs.promises.writeFile(cachedTagsPath(videoId), JSON.stringify(tags));
        await fs.promises.rename(partPath, cachedMp3Path(videoId));
    } finally {
        for (const f of [metaPath, coverPath, rawPath, partPath]) fs.unlink(f, () => {});
    }
    return readCachedSong(videoId);
}

// Warm the cache ahead of time (the next songs in a queue, songs just added
// to a library) so they start instantly. At most two at once in the
// background, so a burst of adds doesn't swamp the box.
const prefetchQueue = [];
let prefetchRunning = 0;
const PREFETCH_CONCURRENCY = 2;
function prefetchSong(videoId) {
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return;
    if (musicEncodesInFlight.has(videoId) || prefetchQueue.includes(videoId) || prefetchQueue.length >= 50) return;
    prefetchQueue.push(videoId);
    pumpPrefetch();
}
function pumpPrefetch() {
    while (prefetchRunning < PREFETCH_CONCURRENCY && prefetchQueue.length) {
        const id = prefetchQueue.shift();
        prefetchRunning++;
        ensureSongCached(id)
            .catch(e => { maybeUpdateAfterFailure(e); console.error(`[music/prefetch] ${id}:`, String(e.message).split('\n')[0]); })
            .finally(() => { prefetchRunning--; pumpPrefetch(); });
    }
}

async function ensureSongCached(videoId) {
    const cached = await readCachedSong(videoId);
    if (cached) return cached;
    if (!musicEncodesInFlight.has(videoId)) {
        musicEncodesInFlight.set(videoId, encodeSongToCache(videoId).finally(() => musicEncodesInFlight.delete(videoId)));
    }
    return musicEncodesInFlight.get(videoId);
}

async function addSongToLibrary(user, videoId, { title, artist, fileName }) {
    await admin.database().ref(`users/${user}/songs/${videoId}`).transaction(cur => ({
        ...(cur || {}),
        title, artist,
        ...(fileName ? { fileName } : {}),
        addedAt: cur?.addedAt || Date.now(),
    }));
}

const videoIdFromUrl = (url) => (/^https?:\/\/(www\.)?(youtube\.com|youtu\.be)\//.test(url || '')
    ? url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/)?.[1] || null
    : null);

// Download one song as MP3 (and add it to My Songs).
app.post('/music/download', async (req, res) => {
    const { user, token, url } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const videoId = videoIdFromUrl(url);
    if (!videoId) return res.status(400).json({ error: 'Invalid YouTube URL' });
    try {
        const song = await ensureSongCached(videoId);
        addSongToLibrary(user, videoId, song.tags).catch(e => logError(user, '/music/download library', e).catch(() => {}));
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', song.size);
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(song.tags.fileName)}.mp3`);
        res.setHeader('X-Title', encodeURIComponent(song.tags.fileName));
        res.setHeader('Access-Control-Expose-Headers', 'X-Title');
        const rs = fs.createReadStream(song.mp3);
        rs.on('error', () => res.destroy());
        rs.pipe(res);
    } catch (e) {
        console.error('[music/download] failed:', e.message.split('\n')[0]);
        logError(user, '/music/download', e).catch(() => {});
        const f = ytFailure(e, 'Download failed. Try again in a moment.');
        if (!res.headersSent) res.status(f.status).json({ error: f.error });
    }
});

// My Songs list, newest first, with whether each is ready to download offline.
app.post('/music/library', async (req, res) => {
    const { user, token } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const songs = (await admin.database().ref(`users/${user}/songs`).once('value')).val() || {};
        const list = await Promise.all(Object.entries(songs).map(async ([videoId, s]) => ({
            videoId,
            title: s.title || videoId,
            artist: s.artist || '',
            addedAt: s.addedAt || 0,
            thumbnail: thumbnailFor(videoId),
            cached: !!(await readCachedSong(videoId)),
        })));
        list.sort((a, b) => b.addedAt - a.addedAt);
        res.json({ songs: list });
    } catch (e) {
        logError(user, '/music/library', e).catch(() => {});
        res.status(500).json({ error: 'Could not load My Songs' });
    }
});

app.post('/music/library/add', async (req, res) => {
    const { user, token, song } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const s = sanitizeLibrarySong(song);
    if (!s) return res.status(400).json({ error: 'Invalid song' });
    try {
        await addSongToLibrary(user, s.videoId, s);
        prefetchSong(s.videoId);
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/library/add', e).catch(() => {});
        res.status(500).json({ error: 'Could not save the song' });
    }
});

// The player asks for the next songs in its queue to be made ready early.
app.post('/music/prefetch', async (req, res) => {
    const { user, token, videoIds } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    for (const id of (Array.isArray(videoIds) ? videoIds : []).slice(0, 3)) prefetchSong(String(id));
    res.json({ ok: true });
});

app.post('/music/library/remove', async (req, res) => {
    const { user, token, videoId } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return res.status(400).json({ error: 'Invalid song' });
    try {
        const db = admin.database();
        await db.ref(`users/${user}/songs/${videoId}`).remove();
        // …and from every playlist it was in.
        const playlistsRef = db.ref(`users/${user}/playlists`);
        const update = playlistRemovalUpdate((await playlistsRef.once('value')).val(), videoId, Date.now());
        if (update) await playlistsRef.update(update);
        res.json({ ok: true, playlistsUpdated: update ? Object.keys(update).length / 2 : 0 });
    } catch (e) {
        logError(user, '/music/library/remove', e).catch(() => {});
        res.status(500).json({ error: 'Could not remove the song' });
    }
});

// Prepare one song for offline download without sending it — "Download all"
// calls this for each uncached song (with progress), then fetches the ZIP.
app.post('/music/cache', async (req, res) => {
    const { user, token, videoId } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return res.status(400).json({ error: 'Invalid song' });
    try {
        const song = await ensureSongCached(videoId);
        addSongToLibrary(user, videoId, song.tags).catch(() => {});
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/cache', e).catch(() => {});
        const f = ytFailure(e, 'Could not prepare this song.');
        res.status(f.status).json({ error: f.error });
    }
});

// Every ready song in My Songs as one ZIP. GET with query auth so the browser
// streams it straight to disk (no giant in-memory blob). MP3s don't compress,
// so entries are stored.
app.get('/music/library/zip', async (req, res) => {
    const { user, token } = req.query;
    if (!await Authenticate(user, token)) return res.status(401).end();
    try {
        const songs = (await admin.database().ref(`users/${user}/songs`).once('value')).val() || {};
        const ready = (await Promise.all(Object.keys(songs).map(readCachedSong))).filter(Boolean);
        if (ready.length === 0) return res.status(404).json({ error: 'No songs are ready to download yet.' });
        const names = zipEntryNames(ready.map(s => s.tags.fileName));
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="My Songs.zip"`);
        const zip = archiver('zip', { store: true });
        zip.on('error', () => res.destroy());
        res.on('close', () => { if (!res.writableFinished) zip.abort(); });
        zip.pipe(res);
        ready.forEach((s, i) => zip.file(s.mp3, { name: names[i] }));
        await zip.finalize();
    } catch (e) {
        logError(user, '/music/library/zip', e).catch(() => {});
        if (!res.headersSent) res.status(500).json({ error: 'Could not build the ZIP' });
    }
});

// Square album cover for a cached song (the art embedded in its MP3), for
// the player, My Songs, and the phone lock-screen widget. Public, like
// YouTube's own thumbnails, but only for songs this server already holds —
// so it can't be used as an open thumbnail proxy. Extracted once, then served
// from disk.
const cachedCoverPath = (videoId) => path.join(MUSIC_CACHE_DIR, `${videoId}.jpg`);
const coverExtractions = new Map();
function extractCover(videoId) {
    if (!coverExtractions.has(videoId)) {
        const out = cachedCoverPath(videoId);
        const tmp = `${out}.${Date.now()}.part.jpg`;
        coverExtractions.set(videoId, new Promise((resolve) => {
            const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-i', cachedMp3Path(videoId), '-an', '-c:v', 'copy', '-f', 'image2', tmp]);
            ff.on('error', () => resolve(false));
            ff.on('close', async (code) => {
                const ok = code === 0 && (await fs.promises.stat(tmp).then(st => st.size > 0).catch(() => false));
                if (ok) await fs.promises.rename(tmp, out).catch(() => {});
                else fs.unlink(tmp, () => {});
                resolve(ok);
            });
        }).finally(() => coverExtractions.delete(videoId)));
    }
    return coverExtractions.get(videoId);
}

app.get('/music/cover/:videoId', async (req, res) => {
    const { videoId } = req.params;
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return res.status(400).end();
    const cover = cachedCoverPath(videoId);
    let have = await fs.promises.stat(cover).then(() => true).catch(() => false);
    if (!have) {
        const hasSong = await fs.promises.stat(cachedMp3Path(videoId)).then(() => true).catch(() => false);
        if (!hasSong) return res.status(404).end();
        have = await extractCover(videoId);
    }
    if (!have) return res.status(404).end();
    res.setHeader('Cache-Control', 'public, max-age=2592000');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.sendFile(cover, { headers: { 'Content-Type': 'image/jpeg' } });
});

// ── Playlists ───────────────────────────────────────────────────────────────
// users/{u}/playlists/{id} = { name, songs: [videoId…], createdAt, updatedAt }

app.post('/music/playlists', async (req, res) => {
    const { user, token } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const all = (await admin.database().ref(`users/${user}/playlists`).once('value')).val() || {};
        const playlists = Object.entries(all).map(([id, p]) => ({
            id, name: p.name || 'Playlist', songs: Array.isArray(p.songs) ? p.songs : [],
            createdAt: p.createdAt || 0, updatedAt: p.updatedAt || 0,
        })).sort((a, b) => b.updatedAt - a.updatedAt);
        res.json({ playlists });
    } catch (e) {
        logError(user, '/music/playlists', e).catch(() => {});
        res.status(500).json({ error: 'Could not load playlists' });
    }
});

app.post('/music/playlists/create', async (req, res) => {
    const { user, token, name, songs } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const clean = sanitizePlaylistName(name);
    if (!clean) return res.status(400).json({ error: 'Give the playlist a name' });
    try {
        const now = Date.now();
        const ref = await admin.database().ref(`users/${user}/playlists`).push({
            name: clean, songs: sanitizePlaylistSongs(songs), createdAt: now, updatedAt: now,
        });
        res.json({ id: ref.key });
    } catch (e) {
        logError(user, '/music/playlists/create', e).catch(() => {});
        res.status(500).json({ error: 'Could not create the playlist' });
    }
});

app.post('/music/playlists/update', async (req, res) => {
    const { user, token, id, name, songs } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    if (!isValidPlaylistId(id)) return res.status(400).json({ error: 'Invalid playlist' });
    const patch = { updatedAt: Date.now() };
    if (name !== undefined) {
        const clean = sanitizePlaylistName(name);
        if (!clean) return res.status(400).json({ error: 'Give the playlist a name' });
        patch.name = clean;
    }
    if (songs !== undefined) patch.songs = sanitizePlaylistSongs(songs);
    try {
        const ref = admin.database().ref(`users/${user}/playlists/${id}`);
        if (!(await ref.once('value')).exists()) return res.status(404).json({ error: 'Playlist not found' });
        await ref.update(patch);
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/playlists/update', e).catch(() => {});
        res.status(500).json({ error: 'Could not update the playlist' });
    }
});

app.post('/music/playlists/delete', async (req, res) => {
    const { user, token, id } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    if (!isValidPlaylistId(id)) return res.status(400).json({ error: 'Invalid playlist' });
    try {
        await admin.database().ref(`users/${user}/playlists/${id}`).remove();
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/playlists/delete', e).catch(() => {});
        res.status(500).json({ error: 'Could not delete the playlist' });
    }
});

// Stream one song for the in-app player. GET with query auth because it's an
// <audio> src; sendFile handles Range requests, which the player needs for
// seeking. Uncached songs are prepared first (one-time ~15s).
app.get('/music/stream/:videoId', async (req, res) => {
    const { user, token } = req.query;
    if (!await Authenticate(user, token)) return res.status(401).end();
    const { videoId } = req.params;
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return res.status(400).end();
    try {
        const song = await ensureSongCached(videoId);
        res.setHeader('Cache-Control', 'private, max-age=86400');
        if (req.query.download) {
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(song.tags.fileName)}.mp3`);
        }
        res.sendFile(song.mp3, { headers: { 'Content-Type': 'audio/mpeg' } });
    } catch (e) {
        logError(user, '/music/stream', e).catch(() => {});
        const f = ytFailure(e, 'Could not load this song.');
        if (!res.headersSent) res.status(f.status).json({ error: f.error });
    }
});

// ── Shared music player ─────────────────────────────────────────────────────
// users/{u}/player holds what's playing for the whole account: queue, index,
// position (+ when it was reported), paused, shuffle, repeat, and which device
// is actually producing sound. Every signed-in device holds the SSE stream:
// the active device plays and reports progress, the others mirror the state
// and send changes (pause, skip, seek, "play here") through /update.

// Also accepts text/plain JSON: a closing app reports its last state with
// navigator.sendBeacon, which can't send application/json cross-origin.
app.post('/music/player/update', express.text({ type: 'text/plain' }), async (req, res) => {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { user, token, clientId, patch } = body || {};
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const clean = sanitizePlayerUpdate(patch);
    if (Object.keys(clean).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    try {
        const now = Date.now();
        await admin.database().ref(`users/${user}/player`).update({
            ...clean,
            ...('position' in clean ? { positionAt: now } : {}),
            updatedBy: String(clientId || '').slice(0, 64) || 'unknown',
            updatedAt: now,
        });
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/player/update', e).catch(() => {});
        res.status(500).json({ error: 'Could not update the player' });
    }
});

// Listening time from the playing device, about once a minute per song
// (users/{u}/music_listens/{videoId}); only the stats page reads it. Accepts
// text/plain JSON for the sendBeacon flush when the app closes.
app.post('/music/listen', express.text({ type: 'text/plain' }), async (req, res) => {
    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
    const { user, token, listens } = body || {};
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    const clean = sanitizeListenReport(listens);
    if (Object.keys(clean).length === 0) return res.json({ ok: true });
    try {
        const now = Date.now();
        const update = {};
        for (const [id, l] of Object.entries(clean)) {
            update[`${id}/seconds`] = admin.database.ServerValue.increment(l.seconds);
            if (l.title) update[`${id}/title`] = l.title;
            if (l.artist) update[`${id}/artist`] = l.artist;
            update[`${id}/lastAt`] = now;
        }
        await admin.database().ref(`users/${user}/music_listens`).update(update);
        res.json({ ok: true });
    } catch (e) {
        logError(user, '/music/listen', e).catch(() => {});
        res.status(500).json({ error: 'Could not save' });
    }
});

// ── Lyrics (LRCLIB) ─────────────────────────────────────────────────────────
// Time-synced lyrics when LRCLIB has them, plain text otherwise. Cached per
// video (including "none found", so misses aren't looked up again and again).
const lyricsCache = new Map();   // videoId -> { ts, value }
const LYRICS_TTL_MS = 7 * 24 * 3600 * 1000;
const LYRICS_MISS_TTL_MS = 24 * 3600 * 1000;
const LRCLIB_HEADERS = { 'User-Agent': 'golden-hind (https://github.com/mnkjoshi/golden-hind)' };

async function findLyrics({ title, artist, duration }) {
    const { track, artist: who } = cleanLyricsQuery(title, artist);
    if (!track) return null;
    const get = async (params) => {
        try {
            const r = await axios.get('https://lrclib.net/api/get', { params, headers: LRCLIB_HEADERS, timeout: 8000 });
            return pickLyrics(r.data);
        } catch { return null; }
    };
    // Exact match first (with the length when we know it), then a search.
    if (who && duration > 0) {
        const hit = await get({ track_name: track, artist_name: who, duration: Math.round(duration) });
        if (hit) return hit;
    }
    if (who) {
        const hit = await get({ track_name: track, artist_name: who });
        if (hit) return hit;
    }
    try {
        const r = await axios.get('https://lrclib.net/api/search', {
            params: who ? { track_name: track, artist_name: who } : { q: track },
            headers: LRCLIB_HEADERS,
            timeout: 8000,
        });
        const list = Array.isArray(r.data) ? r.data : [];
        const best = list.find(x => x.syncedLyrics) || list.find(x => x.plainLyrics);
        return pickLyrics(best);
    } catch {
        return null;
    }
}

app.post('/music/lyrics', async (req, res) => {
    const { user, token, videoId, title, artist, duration } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    if (!/^[A-Za-z0-9_-]{11}$/.test(String(videoId || ''))) return res.status(400).json({ error: 'videoId required' });
    const hit = lyricsCache.get(videoId);
    if (hit && Date.now() - hit.ts < (hit.value ? LYRICS_TTL_MS : LYRICS_MISS_TTL_MS)) return res.json(hit.value || { none: true });
    try {
        const value = await findLyrics({ title: String(title || '').slice(0, 300), artist: String(artist || '').slice(0, 200), duration: Number(duration) || 0 });
        if (lyricsCache.size >= 2000) lyricsCache.delete(lyricsCache.keys().next().value);
        lyricsCache.set(videoId, { ts: Date.now(), value });
        res.json(value || { none: true });
    } catch (e) {
        logError(user, '/music/lyrics', e).catch(() => {});
        res.json({ none: true });
    }
});

// Recently played / Most played automatic playlists in the library.
app.post('/music/history', async (req, res) => {
    const { user, token } = req.body;
    if (!await Authenticate(user, token)) return res.status(401).json({ error: 'Unauthorized' });
    try {
        const listens = (await admin.database().ref(`users/${user}/music_listens`).once('value')).val();
        res.json(listeningHistory(listens));
    } catch (e) {
        logError(user, '/music/history', e).catch(() => {});
        res.json({ recent: [], most: [] });
    }
});

app.get('/music/player/stream', async (req, res) => {
    const { user, token, clientId } = req.query;
    if (!await Authenticate(user, token)) return res.status(401).end();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.flushHeaders?.();
    try { res.write(': connected\n\n'); } catch {}

    // A named event (not a ':' comment) so the client can tell the stream is alive.
    const heartbeat = setInterval(() => { try { res.write('event: ping\ndata: 1\n\n'); } catch {} }, 25000);
    const ref = admin.database().ref(`users/${user}/player`);
    let first = true;
    const cb = (snap) => {
        const state = snap.val() || {};
        // Skip echoes of this tab's own writes — except on connect, when the
        // device needs the current state no matter who wrote it.
        if (!first && clientId && state.updatedBy === clientId) return;
        first = false;
        try { res.write(`data: ${JSON.stringify({ ...state, serverNow: Date.now() })}\n\n`); } catch {}
    };
    ref.on('value', cb);
    const cleanup = () => { clearInterval(heartbeat); ref.off('value', cb); };
    req.on('close', cleanup);
    req.on('error', cleanup);
});
