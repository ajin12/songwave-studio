# Songwave Studio

**See the shape of any song.** Every dot is a line of lyrics, colored by its mood. Arcs join each line to every other time it is sung, so choruses bloom into nested arches and verses run flat. Press play and watch the song unfold in time.

Search any song, browse an artist's discography (newest first), open a whole album, paste your own lyrics, or stack albums to compare eras. Songwave grew out of a p5.js sketch, *Taylor Swift, By the Eras*, and keeps its spirit: black page, serif type, one dot per line, translucent arcs, and a diverging mood color scale.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or newer (`node -v` to check; on a Mac, `brew install node` works).

```bash
git clone https://github.com/ajin12/songwave-studio.git
cd songwave-studio
npm install
npm run dev
```

The site opens at <http://localhost:5173>. Edits to files in `src/` reload instantly.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server with hot reload |
| `npm test` | Run the unit tests (lyric parsing, repetition, sentiment, colors, album versions) |
| `npm run typecheck` | Type-check the TypeScript |
| `npm run build` | Type-check and build a static site into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |

No API keys or `.env` file are needed.

## Using it

- **Songs / Albums search.** Album results are grouped by artist and sorted newest first; *All albums →* opens the artist's discography: one entry per album by default (deluxe, 3am, platinum, karaoke, clean/explicit and other editions fold into the standard one, while re-recordings like *Taylor's Version* stay separate). *N versions* on a card lists that album's editions, *Every version* shows them all, *Find a version…* searches every release, and a switch adds singles & EPs. Album pages fetch lyrics for each track a few at a time and draw songs as they arrive.
- **Play along** (song pages). Press play and the line being sung glows, its arcs light up, and the rest of the song waits dimmed. Choose the sound source: *Lyrics only* (silent timing), a *YouTube* link, or an *Audio file* you own. *Sync −/+* nudges the lyrics if they drift.
- **Hover a dot** (tap on a phone) to read the line, see how many times it is sung, and light up every repeat. On album pages the same line lights up in other songs too.
- **Find a lyric** (press `/`) highlights matching lines and their repeats.
- **Spacing** zooms the dots apart; **Fit** squeezes everything into the window.
- **View menu**: *Every pair* arcs (each line linked to all its repeats, as in the original sketch) or *Next repeat* (a calmer chain); *Near repeats* also links almost-identical lines ("I knew you were trouble" / "…when you walked in"); *Mood* engine; and four color palettes.
- **Compare albums** (bottom of an album page) stacks another album underneath, like the original folklore + evermore page.
- **Paste lyrics** works for anything with lines (songs, poems, speeches) and for catalog songs whose lyrics can't be found. Pasted lyrics stay in your browser.
- Every view has its own URL (`#/song/<id>`, `#/album/<id>,<id>`), so you can share links.

## Where the data comes from

Nothing is precomputed or hardcoded any more: repetition arcs and sentiment are computed from the lyrics in the browser every time.

| What | Source | Key? | Notes |
| --- | --- | --- | --- |
| Song & album search, track listings, cover art | [iTunes Search API](https://performance-partners.apple.com/search-api) | No | Called via JSONP (it doesn't reliably send CORS headers). Apple asks for ~20 calls/min, so results are cached in `localStorage` for a week. |
| Lyrics & line timestamps | [LRCLIB](https://lrclib.net) | No | Free, open, community-built database with CORS enabled. Matched by title, artist, album and duration, with a search fallback that prefers timestamped (LRC) lyrics. |
| Mood (default) | [VADER](https://github.com/cjhutto/vaderSentiment) via [`vader-sentiment`](https://github.com/vaderSentiment/vaderSentiment-js) | No | Rules-based model for short, informal text: understands negation, intensifiers, "but", caps and "!". Instant, runs locally. |
| Mood (accurate) | [twitter-roberta-base-sentiment-latest](https://huggingface.co/cardiffnlp/twitter-roberta-base-sentiment-latest) via [Transformers.js](https://huggingface.co/docs/transformers.js) | No | Neural model run on your device (WebAssembly). ~125 MB download the first time, then cached. Score = P(positive) − P(negative). |
| Audio | YouTube IFrame API, or a local file | No | See "Play along" below. |
| Repetition | `src/lib/repetition.ts` | – | Lines are normalized (case, punctuation, accents, curly quotes) and grouped. Arcs join every pair of occurrences (or each to the next). "Near repeats" uses an edit-distance ratio ≥ 0.8. |

### Mood: what was tried

| Option | Verdict |
| --- | --- |
| AFINN word list (v1) | Too crude: misses negation ("not happy" scored positive), and many lyric words aren't in the list. |
| **VADER** | **Default.** Same speed and privacy, noticeably better on short lines. |
| **RoBERTa (tweets)** | **Optional "Accurate" mode.** Best on figurative and casual lines; costs a one-time download. |
| Emotion models (e.g. GoEmotions) | Richer (joy / sadness / anger…) but no natural single color scale; a possible future mode. |
| LLM API (e.g. Claude) | Best with whole-song context, but needs an API key and a server. Not worth it for a static site yet. |

Colors are now interpolated in OKLab (perceptually even, no muddy middle), and neutral lines are a dim slate so emotional lines glow instead of the most neutral lines being brightest. Palettes: *Dusk* (default rose → slate → aqua), *Ember & ice* (orange/periwinkle, colorblind-friendly), *Bloom*, and the *Original* red/grey/blue.

### Play along: audio options

| Source | Works? | Limits |
| --- | --- | --- |
| **Lyrics only** | Yes | Silent; just the timing. |
| **YouTube link** | Yes | Paste a link (or use *Find on YouTube*). "Official audio" uploads sync best; music videos often have intros, so use *Sync −/+*. YouTube's search API needs a key, so there's no in-app search. |
| **Audio file** | Yes | Any file you own; it never leaves your computer. |
| iTunes 30-second previews | Not used | Free, but Apple doesn't say where in the song the clip starts, so it can't be synced. |
| Spotify Web Playback SDK | Possible later | Full tracks with exact position, but requires Spotify Premium, a registered app (client ID) and sign-in. |
| Apple MusicKit JS | Possible later | Full tracks for Apple Music subscribers; needs a paid Apple developer account. |

Timing comes from LRCLIB's timestamped lyrics. Songs without timestamps (and pasted lyrics) get evenly spread estimates, which drift.

### The lyrics tradeoff

Lyrics are copyrighted. Licensed APIs (Musixmatch, LyricFind) need a commercial agreement, and the free Musixmatch tier only returns 30% of each song, which would break the repetition analysis. Genius has no lyrics endpoint, and scraping it (or AZLyrics) breaks their terms.

Songwave uses LRCLIB, fetched on demand in each visitor's browser, and never stores or republishes lyrics on a server. That is the usual approach for personal and portfolio projects, but it is not a license. If Songwave ever becomes a commercial product, replace `src/api/lrclib.ts` with a licensed provider; the rest of the app only needs an array of lines. The paste box is always there as a fallback.

## How the code is organized

```
src/
  main.ts            routing (hash URLs), pages, toolbar & View menu, lyric sheet, paste dialog
  player/player.ts   play-along: YouTube / file / silent clocks, line timing
  styles.css         all styling
  viz/
    waveview.ts      canvas renderer: dots, arcs, hover, search highlight, zoom
    model.ts         song/row data and the lyrics → analysis step
  lib/
    lyrics.ts        parse raw lyrics into lines, normalize for comparison
    repetition.ts    group repeated lines and build arcs
    sentiment.ts     per-line mood: VADER, or RoBERTa via Transformers.js (lazy-loaded)
    color.ts         OKLab color scales (from Martin's sketch) and the palettes
  api/
    itunes.ts        search, album & discography lookup, sorting, artwork
    lrclib.ts        lyrics + LRC timestamps, pasted-lyrics storage
    cache.ts         localStorage cache
  ui/                small DOM helper and the built-in example song
tests/               Vitest unit tests
```

Type is [Instrument Serif](https://fonts.google.com/specimen/Instrument+Serif) for titles and lyrics and [Inter](https://rsms.me/inter/) for the interface, both self-hosted via Fontsource. The renderer draws on a canvas the size of the window and redraws as you scroll sideways, so long albums at high zoom stay sharp and fast. It's plain TypeScript with no UI framework, built with [Vite](https://vite.dev).

## Deploying

`npm run build` produces a fully static site in `dist/` with relative paths (the optional neural model's runtime is a separate lazy chunk), so it can be dropped onto GitHub Pages, Netlify, Vercel, Cloudflare Pages or any file host. No server is needed.

## Credits

- Original sketch: lyrics from azlyrics.com, palette checked with [Adobe's accessible color tool](https://color.adobe.com/create/color-accessibility), color scale and lerping from [Martin's sketch](https://openprocessing.org/sketch/1681570).
- Arc diagrams for repetition follow Martin Wattenberg's *The Shape of Song*.
- The built-in example is "Oh My Darling, Clementine" (Percy Montrose, 1884), which is in the public domain.
