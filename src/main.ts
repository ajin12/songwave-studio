import "./styles.css";
import { artwork, lookupAlbum, lookupTrack, searchAlbums, searchSongs, year, type Album, type Track } from "./api/itunes";
import { fetchLyrics, pastedLyrics, savePastedLyrics } from "./api/lrclib";
import { cacheGet, cacheSet } from "./api/cache";
import { SENTIMENT_SCALE } from "./lib/color";
import { analyzeSong, placeholderSong, reanalyze, type RowData, type SongData } from "./viz/model";
import { Waveview } from "./viz/waveview";
import { h, clear } from "./ui/dom";
import { EXAMPLE } from "./ui/example";

const app = document.querySelector<HTMLDivElement>("#app")!;
const NEAR_REPEAT_SIMILARITY = 0.8;

/** Anything a view needs to tear down when the route changes. */
let teardown: (() => void) | null = null;
let routeToken = 0;

// ------------------------------------------------------------------ routing

type Route =
  | { name: "home"; mode: "song" | "album"; q: string }
  | { name: "song"; trackId: number }
  | { name: "album"; ids: number[] }
  | { name: "custom" }
  | { name: "example" };

function parseRoute(): Route {
  const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  switch (parts[0]) {
    case "song":
      return { name: "song", trackId: Number(parts[1]) };
    case "album":
      return { name: "album", ids: (parts[1] ?? "").split(",").map(Number).filter(Boolean) };
    case "paste":
      return { name: "custom" };
    case "example":
      return { name: "example" };
    case "search":
      return { name: "home", mode: parts[1] === "album" ? "album" : "song", q: parts.slice(2).join("/") };
    default:
      return { name: "home", mode: "song", q: "" };
  }
}

export function go(hash: string): void {
  if (location.hash === hash) render();
  else location.hash = hash;
}

window.addEventListener("hashchange", render);

function render(): void {
  teardown?.();
  teardown = null;
  const token = ++routeToken;
  const route = parseRoute();
  clear(app);
  app.append(siteHeader(), h("main.page", { id: "page" }), siteFooter());
  const page = document.getElementById("page")!;
  window.scrollTo({ top: 0 });

  switch (route.name) {
    case "home":
      homeView(page, route.mode, route.q, token);
      break;
    case "song":
      songView(page, route.trackId, token);
      break;
    case "album":
      albumView(page, route.ids, token);
      break;
    case "custom":
      customView(page);
      break;
    case "example":
      vizView(page, {
        rows: [exampleRow()],
        kind: "song",
      });
      break;
  }
}

// ------------------------------------------------------------- chrome

function siteHeader(): HTMLElement {
  return h(
    "header.site-header",
    {},
    h("a.brand", { href: "#/" }, logoMark(), h("span", {}, "Songwave Studio")),
    h(
      "nav.site-nav",
      {},
      h("a", { href: "#/search/album/Taylor%20Swift" }, "Browse albums"),
      h("button.linklike", { type: "button", onclick: () => openPasteDialog() }, "Paste lyrics"),
    ),
  );
}

function logoMark(): SVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 64 40");
  svg.setAttribute("class", "brand__mark");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `<g fill="none" stroke-width="3" stroke-linecap="round"><path d="M6 32a11 11 0 0 1 22 0" stroke="#FF5258" stroke-opacity=".85"/><path d="M18 32a16 16 0 0 1 32 0" stroke="#009DFF" stroke-opacity=".85"/><path d="M28 32a5 5 0 0 1 10 0" stroke="#EBEBEB" stroke-opacity=".8"/></g><g fill="#EBEBEB"><circle cx="6" cy="32" r="2.4"/><circle cx="18" cy="32" r="2.4"/><circle cx="28" cy="32" r="2.4"/><circle cx="38" cy="32" r="2.4"/><circle cx="50" cy="32" r="2.4"/></g>`;
  return svg;
}

function siteFooter(): HTMLElement {
  return h(
    "footer.site-footer",
    {},
    h(
      "p",
      {},
      "Catalog & cover art from the ",
      h("a", { href: "https://performance-partners.apple.com/search-api", target: "_blank", rel: "noopener" }, "iTunes Search API"),
      ". Lyrics from ",
      h("a", { href: "https://lrclib.net", target: "_blank", rel: "noopener" }, "LRCLIB"),
      ", fetched in your browser and never stored on a server. Sentiment from the ",
      h("a", { href: "https://github.com/fnielsen/afinn", target: "_blank", rel: "noopener" }, "AFINN-165"),
      " lexicon.",
    ),
    h(
      "p",
      {},
      "Color scale adapted from ",
      h("a", { href: "https://openprocessing.org/sketch/1681570", target: "_blank", rel: "noopener" }, "Martin's sketch"),
      "; palette checked with ",
      h("a", { href: "https://color.adobe.com/create/color-accessibility", target: "_blank", rel: "noopener" }, "Adobe's accessibility tool"),
      ". Inspired by Martin Wattenberg's ",
      h("em", {}, "The Shape of Song"),
      ".",
    ),
  );
}

function legend(): HTMLElement {
  return h(
    "div.legend",
    { role: "img", "aria-label": "Sentiment color scale: red is negative, grey is neutral, blue is positive" },
    h("span.legend__label", {}, "negative"),
    h("span.legend__bar", { style: `background:${SENTIMENT_SCALE.gradient()}` }),
    h("span.legend__label", {}, "positive"),
  );
}

// ---------------------------------------------------------------- home

function homeView(page: HTMLElement, mode: "song" | "album", q: string, token: number): void {
  const hero = h(
    "section.hero",
    {},
    h("h1.hero__title", {}, "See the shape of a song"),
    h(
      "p.hero__lede",
      {},
      "Every dot is a line of lyrics, colored by its mood. Every arc joins a line to the next time it comes back. Choruses bloom into rainbows; verses run flat.",
    ),
  );

  const input = h("input.search__input", {
    type: "search",
    name: "q",
    placeholder: mode === "album" ? "Search for an album or artist" : "Search for a song or artist",
    value: q,
    "aria-label": "Search",
    autocomplete: "off",
  }) as HTMLInputElement;

  let current = mode;
  const tabs = (["song", "album"] as const).map((m) =>
    h(
      "button.segmented__btn",
      {
        type: "button",
        "aria-pressed": String(m === current),
        onclick: () => {
          current = m;
          tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(["song", "album"][i] === m)));
          input.placeholder = m === "album" ? "Search for an album or artist" : "Search for a song or artist";
          if (input.value.trim()) submit();
          else input.focus();
        },
      },
      m === "song" ? "Songs" : "Albums",
    ),
  );

  const submit = () => {
    const v = input.value.trim();
    if (v) go(`#/search/${current}/${encodeURIComponent(v)}`);
  };

  const form = h(
    "form.search",
    {
      role: "search",
      onsubmit: (e: Event) => {
        e.preventDefault();
        submit();
      },
    },
    h("div.segmented", { role: "group", "aria-label": "Search for" }, tabs),
    input,
    h("button.btn.btn--primary", { type: "submit" }, "Search"),
  );

  const results = h("section.results", { "aria-live": "polite" });
  const preview = h("section.preview");

  page.append(
    hero,
    form,
    h(
      "p.search__alt",
      {},
      "Or ",
      h("button.linklike", { type: "button", onclick: () => openPasteDialog() }, "paste your own lyrics"),
      ", ",
      h("a", { href: "#/search/album/Taylor%20Swift" }, "browse Taylor Swift's eras"),
      ", or ",
      h("a", { href: "#/example" }, "try a classic"),
      ".",
    ),
    results,
    preview,
  );

  if (!q) {
    input.focus();
    // A small live example so the page is never empty.
    const view = new Waveview(preview, {});
    view.setRows([exampleRow()]);
    preview.prepend(h("p.preview__caption", {}, "Hover the dots. This is a folk song with a chorus that keeps coming home."));
    teardown = () => view.destroy();
    return;
  }

  results.append(h("p.muted", {}, "Searching…"));
  const search = current === "album" ? searchAlbums(q) : searchSongs(q);
  search
    .then((items) => {
      if (token !== routeToken) return;
      clear(results);
      if (!items.length) {
        results.append(h("p.muted", {}, `Nothing found for “${q}”. Try another spelling, or paste the lyrics yourself.`));
        return;
      }
      results.append(
        h(
          "ul.grid",
          {},
          items.map((it) => ("trackId" in it ? songCard(it) : albumCard(it))),
        ),
      );
    })
    .catch((err: Error) => {
      if (token !== routeToken) return;
      clear(results);
      results.append(h("p.error", {}, err.message, " You can still paste lyrics yourself."));
    });
}

function songCard(t: Track): HTMLElement {
  return h(
    "li.card",
    {},
    h(
      "a.card__link",
      { href: `#/song/${t.trackId}` },
      h("img.card__art", { src: artwork(t.artworkUrl100, 200) ?? "", alt: "", loading: "lazy", width: 200, height: 200 }),
      h("span.card__title", {}, t.trackName),
      h("span.card__sub", {}, `${t.artistName} · ${t.collectionName}`),
    ),
  );
}

function albumCard(a: Album): HTMLElement {
  return h(
    "li.card",
    {},
    h(
      "a.card__link",
      { href: `#/album/${a.collectionId}` },
      h("img.card__art", { src: artwork(a.artworkUrl100, 200) ?? "", alt: "", loading: "lazy", width: 200, height: 200 }),
      h("span.card__title", {}, a.collectionName),
      h("span.card__sub", {}, [a.artistName, year(a.releaseDate), a.trackCount ? `${a.trackCount} tracks` : ""].filter(Boolean).join(" · ")),
    ),
  );
}

// --------------------------------------------------------------- songs

function exampleRow(): RowData {
  const song = analyzeSong(placeholderSong("example", EXAMPLE.title, EXAMPLE.artist), EXAMPLE.lyrics);
  return { id: "example", title: EXAMPLE.title, subtitle: EXAMPLE.artist, songs: [song] };
}

async function loadLyricsInto(song: SongData, t: Track): Promise<SongData> {
  const pasted = pastedLyrics(t.trackId);
  if (pasted) return analyzeSong(song, pasted);
  try {
    const res = await fetchLyrics({
      track: t.trackName,
      artist: t.artistName,
      album: t.collectionName,
      durationSec: t.trackTimeMillis ? t.trackTimeMillis / 1000 : undefined,
    });
    if (res.text) return analyzeSong(song, res.text);
    return { ...song, status: res.instrumental ? "instrumental" : "missing" };
  } catch (e) {
    return { ...song, status: "error", error: (e as Error).message };
  }
}

function songView(page: HTMLElement, trackId: number, token: number): void {
  page.append(h("p.muted.center", {}, "Finding the song…"));
  lookupTrack(trackId)
    .then(async (t) => {
      if (!t) throw new Error("We couldn't find that song in the catalog.");
      const base = placeholderSong(`t${t.trackId}`, t.trackName, t.artistName, t.trackId);
      const song = await loadLyricsInto(base, t);
      if (token !== routeToken) return;
      clear(page);
      vizView(page, {
        kind: "song",
        rows: [
          {
            id: `t${t.trackId}`,
            title: t.trackName,
            subtitle: [t.artistName, t.collectionName, year(t.releaseDate)].filter(Boolean).join(" · "),
            cover: artwork(t.artworkUrl100, 300),
            songs: [song],
          },
        ],
        track: t,
      });
    })
    .catch((e: Error) => {
      if (token !== routeToken) return;
      clear(page);
      page.append(h("p.error.center", {}, e.message), h("p.center", {}, h("a", { href: "#/" }, "Back to search")));
    });
}

function albumView(page: HTMLElement, ids: number[], token: number): void {
  if (!ids.length) return go("#/");
  page.append(h("p.muted.center", {}, "Opening the album…"));
  Promise.all(ids.map((id) => lookupAlbum(id)))
    .then((albums) => {
      if (token !== routeToken) return;
      clear(page);
      const tracksById = new Map<string, Track>();
      const rows: RowData[] = albums.map(({ album, tracks }) => ({
        id: `a${album.collectionId}`,
        title: album.collectionName,
        subtitle: [album.artistName, year(album.releaseDate), `${tracks.length} songs`].filter(Boolean).join(" · "),
        cover: artwork(album.artworkUrl100, 300),
        songs: tracks.map((t) => {
          tracksById.set(`t${t.trackId}`, t);
          return placeholderSong(`t${t.trackId}`, t.trackName, t.artistName, t.trackId);
        }),
      }));
      const viz = vizView(page, { kind: "album", rows, albumIds: ids });

      // Fetch lyrics a few at a time, painting each song as it lands.
      const queue = rows.flatMap((r) => r.songs.map((s) => ({ r, s })));
      let done = 0;
      const worker = async () => {
        while (queue.length) {
          const { r, s } = queue.shift()!;
          const filled = await loadLyricsInto(s, tracksById.get(s.id)!);
          if (token !== routeToken) return;
          r.songs = r.songs.map((x) => (x.id === s.id ? filled : x));
          done++;
          viz.update(rows, done === tracksById.size);
        }
      };
      void Promise.all([worker(), worker(), worker(), worker()]);
    })
    .catch((e: Error) => {
      if (token !== routeToken) return;
      clear(page);
      page.append(h("p.error.center", {}, e.message), h("p.center", {}, h("a", { href: "#/" }, "Back to search")));
    });
}

function customView(page: HTMLElement): void {
  const custom = cacheGet<{ title: string; artist: string; lyrics: string }>("custom");
  if (!custom) {
    page.append(h("p.muted.center", {}, "Paste some lyrics to get started."));
    openPasteDialog();
    return;
  }
  const song = analyzeSong(placeholderSong("custom", custom.title || "Untitled", custom.artist), custom.lyrics);
  vizView(page, {
    kind: "song",
    rows: [{ id: "custom", title: custom.title || "Untitled", subtitle: custom.artist || "Your lyrics", songs: [song] }],
    editable: true,
  });
}

// -------------------------------------------------------- visualization page

interface VizOptions {
  kind: "song" | "album";
  rows: RowData[];
  track?: Track;
  albumIds?: number[];
  editable?: boolean;
}

function vizView(page: HTMLElement, opts: VizOptions): { update: (rows: RowData[], complete: boolean) => void } {
  let rows = opts.rows;
  let similarity = cacheGet<boolean>("pref:near") ? NEAR_REPEAT_SIMILARITY : 1;
  const isAlbum = opts.kind === "album";

  // --- toolbar
  const spacingDefault = "fit";
  const savedSpacing = cacheGet<number | "fit">(`pref:spacing:${opts.kind}`) ?? spacingDefault;
  const slider = h("input.slider", { type: "range", min: 1.5, max: isAlbum ? 26 : 48, step: 0.5, "aria-label": "Line spacing" }) as HTMLInputElement;
  const fitBtn = h("button.btn.btn--ghost", { type: "button", title: "Fit everything in the window" }, "Fit");
  const find = h("input.find", { type: "search", placeholder: "Find a lyric…", "aria-label": "Find a lyric" }) as HTMLInputElement;
  const near = h("input", { type: "checkbox" }) as HTMLInputElement;
  near.checked = similarity < 1;
  const findCount = h("span.find__count", { "aria-live": "polite" });

  const helpOpen = cacheGet<boolean>("pref:help") ?? true;
  const help = h(
    "div.help",
    { hidden: !helpOpen },
    h(
      "p",
      {},
      h("strong", {}, "How to read it. "),
      "Each dot is one line of lyrics, left to right in the order it is sung. When a line comes back, an arc links it to its next appearance, so a chorus that repeats draws a family of nested arches. Color is the line's sentiment, from red (negative) through grey (neutral) to blue (positive).",
    ),
    h(
      "p",
      {},
      h("strong", {}, "Try it. "),
      "Hover a dot (or tap on a phone) to read the line and light up every place it repeats",
      isAlbum ? ", including the same line in other songs on the album" : "",
      ". Type in ",
      h("em", {}, "Find a lyric"),
      " to highlight matching lines. ",
      h("em", {}, "Near repeats"),
      " also links lines that are almost the same. Drag the spacing slider to zoom",
      isAlbum ? ", scroll sideways to travel through the album, and click a song title to open it on its own." : ".",
    ),
    h("p.help__fine", {}, "Sentiment is a word-list estimate (AFINN-165): quick and private, but it can miss sarcasm, metaphor and context."),
  );
  const helpBtn = h(
    "button.btn.btn--ghost.btn--round",
    {
      type: "button",
      "aria-label": "How to read this",
      "aria-expanded": String(helpOpen),
      onclick: () => {
        help.hidden = !help.hidden;
        helpBtn.setAttribute("aria-expanded", String(!help.hidden));
        cacheSet("pref:help", !help.hidden, 0);
      },
    },
    "?",
  );

  const toolbar = h(
    "div.toolbar",
    {},
    h("a.btn.btn--ghost", { href: "#/" }, "← New search"),
    h("label.toolbar__group", {}, h("span.toolbar__label", {}, "Spacing"), slider, fitBtn),
    h("label.toolbar__group.find__wrap", {}, find, findCount),
    h("label.toolbar__group.toggle", {}, near, h("span", {}, "Near repeats")),
    legend(),
    helpBtn,
  );

  const vizHost = h("section.viz");
  const below = h("section.below");
  page.append(toolbar, help, vizHost, below);

  // --- the drawing
  let sheet: LyricSheet | null = null;
  const view = new Waveview(vizHost, {
    clickableTitles: isAlbum,
    onSongClick: (song) => song.trackId && go(`#/song/${song.trackId}`),
    onHover: (hv) => sheet?.highlight(hv ? hv.line : null),
  });
  view.setRows(rows);

  const applySpacing = (v: number | "fit") => {
    view.setSpacing(v);
    slider.value = String(view.currentSpacing);
    fitBtn.classList.toggle("is-active", v === "fit");
    cacheSet(`pref:spacing:${opts.kind}`, v, 0);
  };
  applySpacing(savedSpacing);
  slider.addEventListener("input", () => applySpacing(Number(slider.value)));
  fitBtn.addEventListener("click", () => applySpacing("fit"));

  const updateFind = () => {
    view.setQuery(find.value);
    const q = find.value.trim().toLowerCase();
    if (!q) {
      findCount.textContent = "";
      sheet?.filter("");
      return;
    }
    let n = 0;
    for (const r of rows) for (const s of r.songs) n += s.lines.filter((l) => l.toLowerCase().includes(q)).length;
    findCount.textContent = n ? `${n} line${n === 1 ? "" : "s"}` : "no match";
    sheet?.filter(q);
  };
  find.addEventListener("input", updateFind);

  near.addEventListener("change", () => {
    similarity = near.checked ? NEAR_REPEAT_SIMILARITY : 1;
    cacheSet("pref:near", near.checked, 0);
    rows = rows.map((r) => ({ ...r, songs: r.songs.map((s) => reanalyze(s, similarity)) }));
    view.setRows(rows);
    renderBelow();
  });

  // --- below the drawing: lyric sheet & stats (song) or summary (album)
  const renderBelow = () => {
    clear(below);
    sheet = null;
    if (isAlbum) {
      below.append(albumSummary(rows));
      if (opts.albumIds) below.append(compareBox(opts.albumIds));
      return;
    }
    const song = rows[0].songs[0];
    if (song.status === "ready") {
      below.append(songStats(song));
      sheet = new LyricSheet(song, (line) => view.focusLine(song.id, line));
      below.append(sheet.el);
      if (find.value) sheet.filter(find.value.trim().toLowerCase());
    }
    if (opts.track || opts.editable) below.append(fixLyricsBox(song, opts));
  };
  renderBelow();

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
      e.preventDefault();
      find.focus();
    }
    if (e.key === "Escape" && document.activeElement === find) {
      find.value = "";
      updateFind();
    }
  };
  window.addEventListener("keydown", onKey);
  teardown = () => {
    view.destroy();
    window.removeEventListener("keydown", onKey);
  };

  return {
    update: (next, complete) => {
      rows = next.map((r) => ({ ...r, songs: r.songs.map((s) => reanalyze(s, similarity)) }));
      view.setRows(rows);
      if (find.value) updateFind();
      if (complete || isAlbum) renderBelow();
    },
  };
}

function songStats(song: SongData): HTMLElement {
  const rep = song.rep;
  const avg = song.sentiment.reduce((a, b) => a + b, 0) / Math.max(1, song.sentiment.length);
  const top = rep.mostRepeatedLine;
  const unique = rep.groupSize.length;
  return h(
    "dl.stats",
    {},
    stat("Lines", String(song.lines.length)),
    stat("Distinct lines", String(unique)),
    stat("Repeated", `${Math.round(rep.repeatedShare * 100)}%`),
    stat("Average mood", `${avg >= 0 ? "+" : "−"}${Math.abs(avg).toFixed(2)}`, SENTIMENT_SCALE.css(avg * 3)),
    top >= 0
      ? stat("Most repeated", `“${song.lines[top]}” ×${rep.groupSize[rep.group[top]]}`, undefined, "stat--wide")
      : null,
  );
}

function stat(label: string, value: string, color?: string, extra = ""): HTMLElement {
  return h(`div.stat${extra ? "." + extra : ""}` as "div", {}, h("dt", {}, label), h("dd", { style: color ? `color:${color}` : undefined }, value));
}

function albumSummary(rows: RowData[]): HTMLElement {
  const wrap = h("div.album-summary");
  for (const r of rows) {
    const ready = r.songs.filter((s) => s.status === "ready");
    const lines = ready.reduce((n, s) => n + s.lines.length, 0);
    const rep = ready.reduce((n, s) => n + s.rep.repeatedShare * s.lines.length, 0);
    const ranked = [...ready].sort((a, b) => b.rep.repeatedShare - a.rep.repeatedShare);
    const loading = r.songs.filter((s) => s.status === "loading").length;
    const missing = r.songs.filter((s) => s.status === "missing" || s.status === "error").length;
    wrap.append(
      h(
        "div.album-summary__row",
        {},
        h("h2", {}, r.title),
        h(
          "p.muted",
          {},
          [
            `${ready.length} of ${r.songs.length} songs drawn`,
            lines ? `${lines} lines` : "",
            lines ? `${Math.round((rep / lines) * 100)}% repeated` : "",
            loading ? `${loading} still loading` : "",
            missing ? `${missing} without lyrics` : "",
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        ranked.length >= 2
          ? h(
              "p",
              {},
              "Most repetitive: ",
              songLink(ranked[0]),
              ` (${Math.round(ranked[0].rep.repeatedShare * 100)}%). Least: `,
              songLink(ranked[ranked.length - 1]),
              ` (${Math.round(ranked[ranked.length - 1].rep.repeatedShare * 100)}%).`,
            )
          : null,
      ),
    );
  }
  return wrap;
}

function songLink(s: SongData): HTMLElement {
  return s.trackId ? h("a", { href: `#/song/${s.trackId}` }, h("em", {}, s.title)) : h("em", {}, s.title);
}

/** Search for another album and stack it underneath, like the original folklore + evermore page. */
function compareBox(ids: number[]): HTMLElement {
  const input = h("input.search__input", { type: "search", placeholder: "Add another album to compare", "aria-label": "Add an album" }) as HTMLInputElement;
  const list = h("ul.compare__list");
  const form = h(
    "form.compare",
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        clear(list);
        list.append(h("li.muted", {}, "Searching…"));
        try {
          const albums = await searchAlbums(q, 8);
          clear(list);
          for (const a of albums.filter((a) => !ids.includes(a.collectionId))) {
            list.append(
              h(
                "li",
                {},
                h(
                  "button.compare__item",
                  { type: "button", onclick: () => go(`#/album/${[...ids, a.collectionId].join(",")}`) },
                  h("img", { src: artwork(a.artworkUrl100, 60) ?? "", alt: "", width: 36, height: 36 }),
                  h("span", {}, a.collectionName, h("small", {}, ` ${a.artistName} · ${year(a.releaseDate)}`)),
                ),
              ),
            );
          }
          if (!list.childElementCount) list.append(h("li.muted", {}, "No albums found."));
        } catch (err) {
          clear(list);
          list.append(h("li.error", {}, (err as Error).message));
        }
      },
    },
    h("h3", {}, "Compare albums"),
    h("div.compare__bar", {}, input, h("button.btn", { type: "submit" }, "Search")),
    list,
  );
  return form;
}

function fixLyricsBox(song: SongData, opts: VizOptions): HTMLElement {
  const missing = song.status !== "ready";
  const t = opts.track;
  const message =
    song.status === "instrumental"
      ? "This track is listed as instrumental, so there are no lyrics to draw."
      : song.status === "error"
        ? `We couldn't reach the lyrics service (${song.error}). You can paste the lyrics instead.`
        : missing
          ? "We couldn't find lyrics for this song. If you have them, paste them below and Songwave will draw it."
          : null;

  const area = h("textarea.paste__text", { rows: 12, placeholder: "Paste lyrics here, one line per line." }) as HTMLTextAreaElement;
  if (song.raw) area.value = song.raw;
  const details = h(
    "details.fix",
    { open: missing },
    h("summary", {}, missing ? "Paste lyrics for this song" : "Lyrics wrong? Edit or paste your own"),
    area,
    h(
      "div.fix__actions",
      {},
      h(
        "button.btn.btn--primary",
        {
          type: "button",
          onclick: () => {
            if (!area.value.trim()) return;
            if (t) {
              savePastedLyrics(t.trackId, area.value);
              go(`#/song/${t.trackId}`);
            } else {
              const custom = cacheGet<{ title: string; artist: string; lyrics: string }>("custom");
              cacheSet("custom", { ...(custom ?? { title: "Untitled", artist: "" }), lyrics: area.value }, 0);
              go("#/paste");
            }
          },
        },
        "Draw it",
      ),
      h("span.muted", {}, "Saved only in this browser."),
    ),
  );
  return h("div.fix-wrap", {}, message ? h("p.notice", {}, message) : null, details);
}

class LyricSheet {
  readonly el: HTMLElement;
  private items: HTMLElement[] = [];

  constructor(
    private song: SongData,
    onFocus: (line: number | null) => void,
  ) {
    this.el = h("ol.sheet", { "aria-label": "Lyrics" });
    song.lines.forEach((line, i) => {
      const times = song.rep.groupSize[song.rep.group[i]];
      const li = h(
        "li.sheet__line",
        { tabindex: 0, "data-repeat": times > 1 ? "yes" : "no" },
        h("span.sheet__dot", { style: `background:${SENTIMENT_SCALE.css(song.sentiment[i])}` }),
        h("span.sheet__text", {}, line),
        times > 1 ? h("span.sheet__times", {}, `×${times}`) : null,
      );
      li.addEventListener("mouseenter", () => onFocus(i));
      li.addEventListener("focus", () => onFocus(i));
      li.addEventListener("mouseleave", () => onFocus(null));
      li.addEventListener("blur", () => onFocus(null));
      this.items.push(li);
      this.el.append(li);
    });
  }

  highlight(line: number | null): void {
    const g = line === null ? -1 : this.song.rep.group[line];
    this.items.forEach((li, i) => {
      li.classList.toggle("is-current", i === line);
      li.classList.toggle("is-repeat", g >= 0 && i !== line && this.song.rep.group[i] === g);
    });
  }

  filter(q: string): void {
    this.items.forEach((li, i) => li.classList.toggle("is-match", !!q && this.song.lines[i].toLowerCase().includes(q)));
  }
}

// ---------------------------------------------------------------- paste dialog

function openPasteDialog(): void {
  const prev = cacheGet<{ title: string; artist: string; lyrics: string }>("custom");
  const title = h("input", { name: "title", placeholder: "Song title", value: prev?.title ?? "" }) as HTMLInputElement;
  const artist = h("input", { name: "artist", placeholder: "Artist (optional)", value: prev?.artist ?? "" }) as HTMLInputElement;
  const lyrics = h("textarea.paste__text", { name: "lyrics", rows: 14, required: true, placeholder: "Paste lyrics here. Blank lines and [Chorus] labels are ignored." }) as HTMLTextAreaElement;
  lyrics.value = prev?.lyrics ?? "";
  const dialog = h(
    "dialog.dialog",
    {},
    h(
      "form.paste",
      {
        method: "dialog",
        onsubmit: (e: Event) => {
          const submitter = (e as SubmitEvent).submitter as HTMLButtonElement | null;
          if (submitter?.value !== "draw") return;
          if (!lyrics.value.trim()) {
            e.preventDefault();
            lyrics.focus();
            return;
          }
          cacheSet("custom", { title: title.value.trim(), artist: artist.value.trim(), lyrics: lyrics.value }, 0);
          go("#/paste");
        },
      },
      h("h2", {}, "Paste your own lyrics"),
      h("p.muted", {}, "Works for anything with lines: songs, poems, speeches. Nothing leaves your browser."),
      h("div.paste__row", {}, title, artist),
      lyrics,
      h(
        "div.paste__actions",
        {},
        h("button.btn.btn--ghost", { type: "submit", value: "cancel", formnovalidate: true }, "Cancel"),
        h("button.btn.btn--primary", { type: "submit", value: "draw" }, "Draw it"),
      ),
    ),
  ) as HTMLDialogElement;
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  (prev ? lyrics : title).focus();
}

render();
