# Songwave Studio

**See the shape of any song.** Every dot is a line of lyrics, colored by its mood. Every arc joins a line to the next time it comes back, so choruses bloom into nested arches and verses run flat.

Search any song or album, paste your own lyrics, or stack albums side by side to compare eras. Songwave grew out of a p5.js sketch, *Taylor Swift, By the Eras*, and keeps its look: black page, serif type, one dot per line, translucent arcs, and a red → grey → blue sentiment scale.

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
| `npm test` | Run the unit tests (lyric parsing, repetition, sentiment, colors) |
| `npm run typecheck` | Type-check the TypeScript |
| `npm run build` | Type-check and build a static site into `dist/` |
| `npm run preview` | Serve the built `dist/` locally |

No API keys or `.env` file are needed.

## Using it

- **Songs / Albums search.** Pick a result to draw it. Album pages fetch lyrics for each track a few at a time and draw songs as they arrive.
- **Hover a dot** (tap on a phone) to read the line, see how many times it is sung, and light up every repeat. On album pages the same line lights up in other songs too.
- **Find a lyric** (press `/`) highlights matching lines and their repeats.
- **Spacing** zooms the dots apart; **Fit** squeezes everything into the window.
- **Near repeats** also links lines that are almost the same ("I knew you were trouble" / "I knew you were trouble when you walked in").
- **Compare albums** (bottom of an album page) stacks another album underneath, like the original folklore + evermore page.
- **Paste lyrics** works for anything with lines (songs, poems, speeches) and for catalog songs whose lyrics can't be found. Pasted lyrics stay in your browser.
- Every view has its own URL (`#/song/<id>`, `#/album/<id>,<id>`), so you can share links.

## Where the data comes from

Nothing is precomputed or hardcoded any more: repetition arcs and sentiment are computed from the lyrics in the browser every time.

| What | Source | Key? | Notes |
| --- | --- | --- | --- |
| Song & album search, track listings, cover art | [iTunes Search API](https://performance-partners.apple.com/search-api) | No | Called via JSONP (it doesn't reliably send CORS headers). Apple asks for ~20 calls/min, so results are cached in `localStorage` for a week. |
| Lyrics | [LRCLIB](https://lrclib.net) | No | Free, open, community-built database with CORS enabled. Matched by title, artist, album and duration, with a search fallback. |
| Sentiment | [AFINN-165](https://github.com/fnielsen/afinn) via the [`sentiment`](https://github.com/thisandagain/sentiment) package | No | Runs locally. Each word scores −5…+5; a line's sum is squashed to −1…1 with VADER's `x / √(x² + 15)`. |
| Repetition | `src/lib/repetition.ts` | – | Lines are normalized (case, punctuation, accents, curly quotes) and grouped; each occurrence is linked to the next. "Near repeats" uses an edit-distance ratio ≥ 0.8. |

### The lyrics tradeoff

Lyrics are copyrighted. Licensed APIs (Musixmatch, LyricFind) need a commercial agreement, and the free Musixmatch tier only returns 30% of each song, which would break the repetition analysis. Genius has no lyrics endpoint, and scraping it (or AZLyrics) breaks their terms.

Songwave uses LRCLIB, fetched on demand in each visitor's browser, and never stores or republishes lyrics on a server. That is the usual approach for personal and portfolio projects, but it is not a license. If Songwave ever becomes a commercial product, replace `src/api/lrclib.ts` with a licensed provider; the rest of the app only needs an array of lines. The paste box is always there as a fallback.

## How the code is organized

```
src/
  main.ts            routing (hash URLs), pages, toolbar, lyric sheet, paste dialog
  styles.css         all styling
  viz/
    waveview.ts      canvas renderer: dots, arcs, hover, search highlight, zoom
    model.ts         song/row data and the lyrics → analysis step
  lib/
    lyrics.ts        parse raw lyrics into lines, normalize for comparison
    repetition.ts    group repeated lines and build arcs
    sentiment.ts     per-line sentiment (AFINN-165)
    color.ts         ColorScale (from Martin's sketch) and the sentiment palette
  api/
    itunes.ts        search, album lookup, artwork
    lrclib.ts        lyrics lookup + pasted-lyrics storage
    cache.ts         localStorage cache
  ui/                small DOM helper and the built-in example song
tests/               Vitest unit tests
```

The renderer draws on a canvas the size of the window and redraws as you scroll sideways, so long albums at high zoom stay sharp and fast. It's plain TypeScript with no UI framework, built with [Vite](https://vite.dev).

## Deploying

`npm run build` produces a fully static site in `dist/` with relative paths, so it can be dropped onto GitHub Pages, Netlify, Vercel, Cloudflare Pages or any file host. No server is needed.

## Credits

- Original sketch: lyrics from azlyrics.com, palette checked with [Adobe's accessible color tool](https://color.adobe.com/create/color-accessibility), color scale and lerping from [Martin's sketch](https://openprocessing.org/sketch/1681570).
- Arc diagrams for repetition follow Martin Wattenberg's *The Shape of Song*.
- The built-in example is "Oh My Darling, Clementine" (Percy Montrose, 1884), which is in the public domain.
