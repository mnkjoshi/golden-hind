# The Golden Hind
<p align="center">
  <img src="https://github.com/mnkjoshi/golden-hind/blob/main/front/src/assets/HindEntry.png" alt="The Golden Hind Logo">
</p>

<p align="center">
  The Golden Hind is a comprehensive media management application designed to help users discover and keep track of their favorite TV shows, movies, and series. The application provides a robust backend with various endpoints for retrieving media details, adding and removing favorites, and managing user authentication. The frontend is built using modern web technologies and offers a seamless user experience for browsing and managing media content. It features a Netflix-style home page, multi-source video playback, smart recommendations, social reviews, and rich account management — all built on a Node.js/Express backend with a React + Vite frontend backed by Firebase.
</p>
---

## Key Features

### Home Page
- **Hero banner** — rotating spotlight of trending titles with TMDB logo images, truncated descriptions, Watch and Trailer buttons
- **Continue Watching** — resumes at the exact last position; shows season/episode and relative last-watched time (e.g. "2h ago"); supports removing items
- **My List / Favourites** — bookmark any title; empty-state prompt when the list is empty
- **Trending** — top 20 TMDB trending titles enriched with logos; filterable by genre pills (Action, Comedy, Drama, etc.)
- **Trailer modal** — YouTube embed fetched live from TMDB, opened inline without leaving the page

### Watch / Player
- **Four video providers** — embeds for providers 1–3, plus native HLS playback via HLS.js + Plyr
- **Resume playback** — position saved every 5 seconds per movie or per season/episode for TV; restores on re-open
- **Volume & speed persistence** — stored in `localStorage`, restored across sessions
- **Up-next countdown** — 5-second overlay before auto-advancing to the next episode; cancellable
- **Auto-next episode** — fires automatically on video end for provider 4; also handles postMessage from embed providers
- **Continue Watching threshold** — only logs a title after 30 seconds of watch time
- **HLS error recovery** — automatic `startLoad` on network errors, `recoverMediaError` on media errors
- **Provider fallback toast** — silent notification when a server is unavailable; playback falls back from Server 1 to 2, then 4
- **10-second skip buttons** — back/forward overlays on the Plyr player, subtle by default, visible on hover
- **Subtitle offset control** — fine-tune subtitle timing in real time
- **Season/episode selector** — inline grid below the player
- **Reviews** — star-rated text reviews per title, with average rating display

### Search
- **Autocomplete suggestions** — debounced (300 ms), pulls top 5 results as you type
- **Search history** — last 8 queries stored in `localStorage`; shown when the search box is focused and empty; individually removable
- **Filter bar** — client-side chips for type (All / Movies / TV Shows), release year, and genre; options built dynamically from actual results
- **Hover tooltip** — rich metadata card (overview, genres, popularity, language) on desktop

### Recommendations
- **Lifetime recommendations** — based on full watch history
- **Recent recommendations** — based on the last few titles watched
- **Instant loading** — recs are cached per user on the server and in the client, served stale-while-revalidate: rows paint immediately and silently refresh in the background when they're older than 12h or the library changed

### Account & Activity
- **Account settings** — view username/email, change password
- **Activity modal** — total watch time, session count, recent watch session log
- **Analytics tracking** — search and navigation events via `/track`

### Books
- **Book search** — Google Books integration with download links

### Music
- **Song lookup** — type a song name to search: official artist tracks from YouTube Music come first (badged "Official audio"), then YouTube results ranked so the artist's own uploads beat fan lyric videos; queue the ones you want, or paste a YouTube link directly
- **MP3 download** — downloads every queued track as an MP3
- **My Songs + player** — every download lands in My Songs; play it like Spotify from a bottom player bar on every page (shuffle, repeat, seek, lock-screen controls)
- **Plays across devices** — one device plays at a time; every other signed-in device shows what's playing and can control it or take over with *Play here*
- **On this device** — save songs into the browser for offline listening, or download the whole library as a ZIP
- **Apple Music** — `tools/apple-music-sync.mjs` (run on a Mac) copies My Songs into the Music app in a "Golden Hind" playlist, skipping songs already in the library, so a normal iPhone sync carries them over

### Stats & Tracking
- **Year in Review** (`/stats`) — lifetime hours, sessions, days watched, last-12-months chart, most-watched titles, longest session, weighted genre breakdown; reachable from the account dropdown
- **Episode watched tracking** — per-episode checkmarks and mark-season-watched on TV detail pages, with a season progress bar; finishing an episode in the player marks it automatically

### Remote Control
- **Player mode** — any signed-in device (e.g. a TV) can expose itself via the remote button in the top bar; it then executes commands sent from other devices on the account
- **TV idle screen** — an exposed device left untouched for 90s shows an appliance-style screensaver: clock, ready status, rotating Continue Watching art
- **Controller mode** — pick an exposed device from the same menu; from then on, pressing Watch on any title plays it there instead of locally, and the watch page becomes a remote with live transport controls (play/pause, seek bar, ±10s, volume, episode prev/next)
- **Live status** — players report what they're doing every 5 seconds; controllers see it stream in over SSE (same transport as watch parties — no websockets)

---

## Backend API Endpoints

All authenticated endpoints require `user` and `token` in the request body. The server returns `"UNV"` with status `202` when authentication fails.

### Auth

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/login` | Authenticate a user; returns a session token |
| POST | `/register` | Create a new account |
| POST | `/verify` | Verify a session token |

### Home

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/home-mini` | Returns user's favourites and continue-watching lists |
| POST | `/home-favourites` | Returns full favourite items with TMDB metadata |
| POST | `/home-continues` | Returns continue-watching items with TMDB metadata |
| POST | `/home-trending` | Returns top 20 TMDB trending titles enriched with `logo_path` |
| POST | `/home-trailer` | Fetches the YouTube trailer/teaser key for a given TMDB title |

**`/home-trailer` request body:**
```json
{ "user": "string", "token": "string", "tmdbId": "number", "mediaType": "movie|tv" }
```
Returns `{ "key": "youtubeVideoKey" }` (key is `null` if no trailer found).

### Search & Discovery

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/search` | Full-text TMDB multi-search; returns array of results with `genre_ids`, `media_type`, etc. |
| POST | `/similar` | Returns similar titles for a given TMDB ID and media type |
| POST | `/recommendations/lifetime` | TMDB recommendations based on full watch history |
| POST | `/recommendations/recent` | TMDB recommendations based on recent watch history |

### Media Details

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/eretrieve` | Episode details (title, overview, runtime, still image) |
| POST | `/mretrieve` | Movie details (title, overview, runtime, poster, genres, cast) |
| POST | `/sretrieve` | Series details (title, seasons, episode counts, poster, genres) |

### Watchlist & Progress

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/favourite` | Add a title to the user's list |
| POST | `/unfavourite` | Remove a title from the user's list |
| POST | `/continue` | Mark a title as in-progress (Continue Watching) |
| POST | `/uncontinue` | Remove a title from Continue Watching |
| POST | `/progress_update` | Save playback position (seconds) for a title |
| POST | `/progress_retrieve` | Retrieve saved playback position for a title |

### Reviews

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/review` | Submit a star-rated text review for a title |
| GET | `/reviews?tmdbId=&mediaType=` | Fetch all reviews for a title |
| GET | `/recently-reviewed` | Fetch recently reviewed titles site-wide |

### Account & Analytics

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/account/info` | Return username and email for the authenticated user |
| POST | `/account/change-password` | Change password (`PUS` = success, `ILD` = wrong current pw, `PWS` = too short) |
| POST | `/watch-time` | Log a watch session (duration + content name) |
| POST | `/user/stats` | Return total watch time and session history |
| POST | `/track` | Log a client-side analytics event |

### Admin

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/admin/data` | Aggregate platform stats (admin only) |
| POST | `/admin/create-user` | Create a user account without the registration flow |

### Proxy & Streaming

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/proxy/hls` | Proxies HLS `.m3u8` / `.ts` segments (rewrites URLs, injects CORS headers) |
| GET | `/proxy/subtitle` | Proxies subtitle files with CORS headers |
| POST | `/server/lookmovie` | Resolves a LookMovie stream URL from a TMDB ID and media type |
| POST | `/server/cdn` | Server 5: HLS stream (via the HLS proxy) and subtitles from a TMDB ID and media type |

### Books

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/book-search?q=` | Google Books search; returns titles, authors, descriptions, and download links |

### Music

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/music/search` | Up to 10 matches for `{ query }`: official YouTube Music songs first, then ranked YouTube results (title, channel, duration, thumbnail, `official`), cached for 10 minutes |
| POST | `/music/download` | Downloads a YouTube `{ url }` as MP3 (title in the `X-Title` header) and adds it to My Songs |
| POST | `/music/library` · `/music/library/add` · `/music/library/remove` | My Songs list, save a song, remove a song |
| POST | `/music/cache` | Prepare one song on the server ahead of time |
| GET | `/music/library/zip` | Every ready song as one ZIP (query auth) |
| GET | `/music/stream/:videoId` | One song for the player, with Range support (`?download=1` to save it) |
| POST | `/music/player/update` | Change the shared player state (queue, index, position, paused, shuffle, repeat, active device) |
| GET | `/music/player/stream` | SSE of the shared player state for this account |

### Stats & Watched

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/stats/wrapped` | Aggregated lifetime watch statistics (totals, top titles, monthly chart, genres) |
| POST | `/watched/get` | Watched-episode map for a title (`{ "s<season>e<episode>": timestamp }`) |
| POST | `/watched/update` | Mark/unmark a set of episodes in one season (single atomic write) |

### Remote Control

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/remote/devices` | Lists the account's exposed player devices with online status and current state |
| POST | `/remote/command` | Sends a whitelisted command (`play`, `pause`, `resume`, `seek`, `seekBy`, `volume`, `episode`, `stop`, `fullscreen`) to a device |
| POST | `/remote/state` | Player devices report their playback state (~5s cadence) |
| GET | `/remote/stream` | SSE. `role=player` registers the device for the life of the connection and receives `command` events; `role=controller` receives the live device list |

---

## Frontend Routes

| Path | Component | Description |
|------|-----------|-------------|
| `/auth` | Auth | Login / register |
| `/app` | App (Home) | Hero banner, Continue Watching, My List, Trending |
| `/search` | Search | Full search with filters |
| `/watch/:id` | Watch | Video player + episode selector + reviews |
| `/books` | Books | Book search |
| `/admin` | Admin | Platform stats (manav only) |

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, Vite, React Router |
| Video | HLS.js, Plyr |
| Backend | Node.js, Express |
| Database | Firebase Realtime Database |
| Auth | Firebase Admin SDK + custom tokens |
| Media API | TMDB (The Movie Database) |
| Email | SendGrid |
| Deployment | Firebase Hosting (frontend), custom server (backend) |

---

## Running Locally

### Backend
```sh
cd back
npm install
# Create a .env file with the variables below, then:
node server.js
```

### Frontend
```sh
cd front
npm install
npm run dev   # http://localhost:3000
```

### Build & Deploy (frontend)
```sh
cd front
npm run build
npm run deploy   # deploys to Firebase Hosting
```

### Environment Variables

Create a `.env` file in `/back`:

| Variable | Description |
|----------|-------------|
| `GOOGLE_CREDENTIALS` | Firebase Admin SDK service account JSON |
| `TMDB_Credentials` | TMDB API key |
| `mailAPIkey` | SendGrid API key |
