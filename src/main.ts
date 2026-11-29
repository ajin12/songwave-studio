import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource-variable/inter";
import "./styles.css";
import {
  albumKind,
  albumTitle,
  artwork,
  groupAlbumsByArtist,
  lookupAlbum,
  lookupArtistAlbums,
  lookupTrack,
  searchAlbums,
  searchArtists,
  searchSongs,
  year,
  type Album,
  type Track,
} from "./api/itunes";
import { groupVersions, matchesQuery, type AlbumGroup } from "./lib/editions";
import { fetchLyrics, pastedLyrics, savePastedLyrics } from "./api/lrclib";
import { cacheGet, cacheSet } from "./api/cache";
import { PALETTES, scaleFor, type ColorScale } from "./lib/color";
import { neuralSong, vaderSong, type SentimentEngine } from "./lib/sentiment";
import type { ArcMode } from "./lib/repetition";
import { analyzeSong, placeholderSong, reanalyze, type AnalysisSettings, type RowData, type SongData } from "./viz/model";
import { Waveview } from "./viz/waveview";
import { PlayerPanel } from "./player/player";
import { h, clear } from "./ui/dom";
import { EXAMPLE } from "./ui/example";

const app = document.querySelector<HTMLDivElement>("#app")!;
const NEAR_REPEAT_SIMILARITY = 0.8;

// ------------------------------------------------------------- preferences

interface Prefs {
  palette: string;
  engine: SentimentEngine;
  arcs: ArcMode;
  near: boolean;
  help: boolean;
}

const prefs: Prefs = {
  palette: "dusk",
  engine: "vader",
  arcs: "pairs",
  near: false,
  help: true,
  ...cacheGet<Partial<Prefs>>("prefs"),
};

function savePrefs(): void {
  cacheSet("prefs", prefs, 0);
}

function settings(): AnalysisSettings {
  return { similarity: prefs.near ? NEAR_REPEAT_SIMILARITY : 1, arcs: prefs.arcs };
}

let scale: ColorScale = scaleFor(prefs.palette);

/** Anything a view needs to tear down when the route changes. */
let teardown: (() => void) | null = null;
let routeToken = 0;

// ------------------------------------------------------------------ routing

type Route =
  | { name: "home"; mode: "song" | "album"; q: string }
  | { name: "song"; trackId: number }
  | { name: "album"; ids: number[] }
  | { name: "artist"; id?: number; q?: string }
  | { name: "custom" }
  | { name: "example" };

function parseRoute(): Route {
  const parts = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  switch (parts[0]) {
    case "song":
      return { name: "song", trackId: Number(parts[1]) };
    case "album":
      return { name: "album", ids: (parts[1] ?? "").split(",").map(Number).filter(Boolean) };
    case "artist":
      return parts[1] === "name" ? { name: "artist", q: parts.slice(2).join("/") } : { name: "artist", id: Number(parts[1]) };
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

function go(hash: string): void {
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
  document.title = "Songwave Studio";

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
    case "artist":
      artistView(page, route, token);
      break;
    case "custom":
      customView(page);
      break;
    case "example":
      vizView(page, { rows: [exampleRow()], kind: "song" });
      break;
  }
}

// ------------------------------------------------------------- chrome

function siteHeader(): HTMLElement {
  return h(
    "header.site-header",
    {},
    h("a.brand", { href: "#/" }, logoMark(), h("span.brand__name", {}, "Songwave", h("em", {}, " Studio"))),
    h(
      "nav.site-nav",
      {},
      h("a", { href: "#/search/song/" }, "Search"),
      h("a", { href: "#/artist/name/Taylor%20Swift" }, "Eras"),
      h("button.linklike", { type: "button", onclick: () => openPasteDialog() }, "Paste lyrics"),
    ),
  );
}

function logoMark(): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 64 40");
  svg.setAttribute("class", "brand__mark");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `<g fill="none" stroke-width="2.6" stroke-linecap="round"><path d="M6 32a11 11 0 0 1 22 0" stroke="#ff5f7e"/><path d="M18 32a16 16 0 0 1 32 0" stroke="#3fd0e6"/><path d="M28 32a5 5 0 0 1 10 0" stroke="#8b90a0"/></g><g fill="#e8e8ee"><circle cx="6" cy="32" r="2.3"/><circle cx="18" cy="32" r="2.3"/><circle cx="28" cy="32" r="2.3"/><circle cx="38" cy="32" r="2.3"/><circle cx="50" cy="32" r="2.3"/></g>`;
  return svg;
}

function siteFooter(): HTMLElement {
  const a = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener" }, text);
  return h(
    "footer.site-footer",
    {},
    h(
      "p",
      {},
      "Catalog & cover art: ",
      a("https://performance-partners.apple.com/search-api", "iTunes Search API"),
      ". Lyrics & timestamps: ",
      a("https://lrclib.net", "LRCLIB"),
      ", fetched in your browser and never stored on a server. Mood: ",
      a("https://github.com/cjhutto/vaderSentiment", "VADER"),
      " or ",
      a("https://huggingface.co/cardiffnlp/twitter-roberta-base-sentiment-latest", "RoBERTa"),
      ", run on your device.",
    ),
    h(
      "p",
      {},
      "Color scale adapted from ",
      a("https://openprocessing.org/sketch/1681570", "Martin's sketch"),
      "; palettes checked with ",
      a("https://color.adobe.com/create/color-accessibility", "Adobe's accessibility tool"),
      ". Arc diagrams after Martin Wattenberg's ",
      h("em", {}, "The Shape of Song"),
      ".",
    ),
  );
}

function legend(): HTMLElement {
  return h(
    "div.legend",
    { role: "img", "aria-label": "Mood color scale: negative to positive" },
    h("span.legend__label", {}, "negative"),
    h("span.legend__bar", { style: `background:${scale.gradient()}` }),
    h("span.legend__label", {}, "positive"),
  );
}

// ---------------------------------------------------------------- home

function homeView(page: HTMLElement, mode: "song" | "album", q: string, token: number): void {
  const hero = h(
    "section.hero",
    {},
    h("p.eyebrow", {}, "Lyric repetition, visualized"),
    h("h1.hero__title", {}, "See the ", h("em", {}, "shape"), " of a song"),
    h(
      "p.hero__lede",
      {},
      "Every dot is a line of lyrics, colored by its mood. Arcs connect each line to every place it comes back, so choruses bloom into arches and verses run flat.",
    ),
  );

  const input = h("input.search__input", {
    type: "search",
    name: "q",
    placeholder: mode === "album" ? "Search an album or artist" : "Search a song or artist",
    value: q,
    "aria-label": "Search",
    autocomplete: "off",
  }) as HTMLInputElement;

  let current = mode;
  const modes = ["song", "album"] as const;
  const tabs = modes.map((m) =>
    h(
      "button.segmented__btn",
      {
        type: "button",
        "aria-pressed": String(m === current),
        onclick: () => {
          current = m;
          tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(modes[i] === m)));
          input.placeholder = m === "album" ? "Search an album or artist" : "Search a song or artist";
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
      h("button.linklike", { type: "button", onclick: () => openPasteDialog() }, "Paste your own lyrics"),
      h("span.dot-sep", {}, "·"),
      h("a", { href: "#/artist/name/Taylor%20Swift" }, "Browse Taylor Swift's eras"),
      h("span.dot-sep", {}, "·"),
      h("a", { href: "#/example" }, "Try a classic"),
    ),
    results,
    preview,
  );

  if (!q) {
    input.focus();
    const view = new Waveview(preview, {});
    view.setScale(scale);
    view.setRows([exampleRow()]);
    preview.prepend(h("p.preview__caption", {}, "Hover the dots — a folk song whose chorus keeps coming home."));
    teardown = () => view.destroy();
    return;
  }

  results.append(h("p.muted.center", {}, "Searching…"));
  const render = async () => {
    if (current === "album") {
      const [albums, artists] = await Promise.all([searchAlbums(q), searchArtists(q, 3).catch(() => [])]);
      if (token !== routeToken) return;
      clear(results);
      const groups = groupAlbumsByArtist(albums);
      if (!groups.length) return noResults(results, q);
      // If the query names an artist, put them first.
      const topArtist = artists[0];
      if (topArtist) groups.sort((a, b) => Number(b.artistId === topArtist.artistId) - Number(a.artistId === topArtist.artistId));
      for (const g of groups) {
        results.append(
          h(
            "div.artist-group",
            {},
            h(
              "div.artist-group__head",
              {},
              h("h2", {}, g.artistName),
              g.artistId ? h("a.btn.btn--ghost", { href: `#/artist/${g.artistId}` }, "All albums →") : null,
            ),
            h("ul.grid", {}, g.albums.map((a) => albumCard(a))),
          ),
        );
      }
    } else {
      const songs = await searchSongs(q);
      if (token !== routeToken) return;
      clear(results);
      if (!songs.length) return noResults(results, q);
      results.append(h("ul.grid", {}, songs.map(songCard)));
    }
  };
  render().catch((err: Error) => {
    if (token !== routeToken) return;
    clear(results);
    results.append(h("p.error.center", {}, err.message, " You can still paste lyrics yourself."));
  });
}

function noResults(el: HTMLElement, q: string): void {
  el.append(h("p.muted.center", {}, `Nothing found for “${q}”. Try another spelling, or paste the lyrics yourself.`));
}

function songCard(t: Track): HTMLElement {
  return h(
    "li.card",
    {},
    h(
      "a.card__link",
      { href: `#/song/${t.trackId}` },
      h("img.card__art", { src: artwork(t.artworkUrl100, 300) ?? "", alt: "", loading: "lazy", width: 300, height: 300 }),
      h("span.card__title", {}, t.trackName),
      h("span.card__sub", {}, `${t.artistName} · ${t.collectionName}`),
    ),
  );
}

function albumCard(a: Album, versions?: { count: number; open: () => void }): HTMLElement {
  const kind = albumKind(a);
  return h(
    "li.card",
    {},
    h(
      "a.card__link",
      { href: `#/album/${a.collectionId}` },
      h("img.card__art", { src: artwork(a.artworkUrl100, 300) ?? "", alt: "", loading: "lazy", width: 300, height: 300 }),
      h("span.card__title", {}, albumTitle(a)),
      h(
        "span.card__sub",
        {},
        [year(a.releaseDate), kind === "album" ? `${a.trackCount ?? "?"} tracks` : kind === "ep" ? "EP" : "Single"].filter(Boolean).join(" · "),
      ),
    ),
    versions && versions.count > 1
      ? h("button.card__versions", { type: "button", onclick: versions.open }, `${versions.count} versions`)
      : null,
  );
}

// -------------------------------------------------------------- artist

function artistView(page: HTMLElement, route: { id?: number; q?: string }, token: number): void {
  page.append(h("p.muted.center.pad", {}, "Loading discography…"));
  (async () => {
    let id = route.id;
    if (!id && route.q) {
      const found = await searchArtists(route.q, 1);
      if (!found.length) throw new Error(`No artist called “${route.q}”.`);
      id = found[0].artistId;
    }
    const { artist, albums } = await lookupArtistAlbums(id!);
    if (token !== routeToken) return;
    clear(page);
    document.title = `${artist.artistName} · Songwave Studio`;
    const groups = groupVersions(albums);
    let singles = cacheGet<boolean>("pref:singles") ?? false;
    let every = cacheGet<boolean>("pref:versions") ?? false;
    let query = "";
    let focus: AlbumGroup | null = null;
    const grid = h("ul.grid");
    const count = h("span.muted");
    const heading = h("div.artist__focus");
    const onShelf = (a: Album) => singles || albumKind(a) === "album";
    const draw = () => {
      clear(grid);
      clear(heading);
      if (focus) {
        const g = focus;
        heading.append(
          h("button.chip", { type: "button", onclick: () => ((focus = null), draw()) }, "← Discography"),
          h("h2", {}, `Every version of ${g.title}`),
        );
        grid.append(...g.versions.map((a) => albumCard(a)));
        count.textContent = `${g.versions.length} versions`;
        return;
      }
      if (query.trim()) {
        // Search reaches every release, whatever the switches say.
        const hits = albums.filter((a) => matchesQuery(a, query));
        grid.append(...hits.map((a) => albumCard(a)));
        if (!hits.length) grid.append(h("li.muted", {}, "Nothing matches that."));
        count.textContent = `${hits.length} ${hits.length === 1 ? "release matches" : "releases match"} “${query.trim()}”`;
        return;
      }
      if (every) {
        const list = albums.filter(onShelf);
        grid.append(...list.map((a) => albumCard(a)));
        count.textContent = `${list.length} releases, every version, newest first`;
        return;
      }
      let shown = groups.filter((g) => onShelf(g.main) && !g.secondary);
      if (!shown.length) shown = groups.filter((g) => onShelf(g.main));
      if (!shown.length) shown = groups;
      grid.append(
        ...shown.map((g) =>
          albumCard(g.main, {
            count: g.versions.length,
            open: () => {
              focus = g;
              draw();
              heading.scrollIntoView({ block: "nearest" });
            },
          }),
        ),
      );
      count.textContent = `${shown.length} ${singles ? "releases" : "albums"}, newest first`;
    };
    const switchFor = (checked: boolean, label: string, onChange: (on: boolean) => void) => {
      const input = h("input", { type: "checkbox" }) as HTMLInputElement;
      input.checked = checked;
      input.addEventListener("change", () => {
        onChange(input.checked);
        focus = null;
        draw();
      });
      return h("label.switch", {}, input, h("span.switch__track"), h("span", {}, label));
    };
    const search = h("input.artist__search", {
      type: "search",
      placeholder: "Find a version…",
      "aria-label": "Find an album or version",
    }) as HTMLInputElement;
    search.addEventListener("input", () => {
      query = search.value;
      focus = null;
      draw();
    });
    page.append(
      h(
        "section.artist",
        {},
        h("p.eyebrow", {}, artist.primaryGenreName ?? "Artist"),
        h("h1.artist__name", {}, artist.artistName),
        h(
          "div.artist__bar",
          {},
          count,
          h(
            "div.artist__controls",
            {},
            search,
            switchFor(singles, "Singles & EPs", (on) => {
              singles = on;
              cacheSet("pref:singles", on, 0);
            }),
            switchFor(every, "Every version", (on) => {
              every = on;
              cacheSet("pref:versions", on, 0);
            }),
          ),
        ),
        heading,
        grid,
      ),
    );
    draw();
  })().catch((e: Error) => {
    if (token !== routeToken) return;
    clear(page);
    page.append(h("p.error.center.pad", {}, e.message), h("p.center", {}, h("a", { href: "#/" }, "Back to search")));
  });
}

// --------------------------------------------------------------- songs

function exampleRow(): RowData {
  const song = analyzeSong(placeholderSong("example", EXAMPLE.title, EXAMPLE.artist), EXAMPLE.lyrics, settings());
  return { id: "example", title: EXAMPLE.title, subtitle: EXAMPLE.artist, songs: [song] };
}

async function loadLyricsInto(song: SongData, t: Track): Promise<SongData> {
  const pasted = pastedLyrics(t.trackId);
  if (pasted) return analyzeSong(song, pasted, settings());
  try {
    const res = await fetchLyrics({
      track: t.trackName,
      artist: t.artistName,
      album: t.collectionName,
      durationSec: t.trackTimeMillis ? t.trackTimeMillis / 1000 : undefined,
    });
    if (res.text) return analyzeSong(song, res.text, settings(), res.synced);
    return { ...song, status: res.instrumental ? "instrumental" : "missing" };
  } catch (e) {
    return { ...song, status: "error", error: (e as Error).message };
  }
}

function trackSong(t: Track): SongData {
  return placeholderSong(`t${t.trackId}`, t.trackName, t.artistName, t.trackId, t.trackTimeMillis ? t.trackTimeMillis / 1000 : undefined);
}

function songView(page: HTMLElement, trackId: number, token: number): void {
  page.append(h("p.muted.center.pad", {}, "Finding the song…"));
  lookupTrack(trackId)
    .then(async (t) => {
      if (!t) throw new Error("We couldn't find that song in the catalog.");
      const song = await loadLyricsInto(trackSong(t), t);
      if (token !== routeToken) return;
      clear(page);
      document.title = `${t.trackName} · Songwave Studio`;
      vizView(page, {
        kind: "song",
        rows: [
          {
            id: `t${t.trackId}`,
            title: t.trackName,
            subtitle: [t.artistName, t.collectionName, year(t.releaseDate)].filter(Boolean).join("  ·  "),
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
      page.append(h("p.error.center.pad", {}, e.message), h("p.center", {}, h("a", { href: "#/" }, "Back to search")));
    });
}

function albumView(page: HTMLElement, ids: number[], token: number): void {
  if (!ids.length) return go("#/");
  page.append(h("p.muted.center.pad", {}, "Opening the album…"));
  Promise.all(ids.map((id) => lookupAlbum(id)))
    .then((albums) => {
      if (token !== routeToken) return;
      clear(page);
      document.title = `${albums.map((a) => albumTitle(a.album)).join(" + ")} · Songwave Studio`;
      const tracksById = new Map<string, Track>();
      const rows: RowData[] = albums.map(({ album, tracks }) => ({
        id: `a${album.collectionId}`,
        title: albumTitle(album),
        subtitle: [album.artistName, year(album.releaseDate), `${tracks.length} songs`].filter(Boolean).join("  ·  "),
        cover: artwork(album.artworkUrl100, 300),
        songs: tracks.map((t) => {
          tracksById.set(`t${t.trackId}`, t);
          return trackSong(t);
        }),
      }));
      const viz = vizView(page, { kind: "album", rows, albumIds: ids, artistId: albums[0].album.artistId });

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
      page.append(h("p.error.center.pad", {}, e.message), h("p.center", {}, h("a", { href: "#/" }, "Back to search")));
    });
}

function customView(page: HTMLElement): void {
  const custom = cacheGet<{ title: string; artist: string; lyrics: string }>("custom");
  if (!custom) {
    page.append(h("p.muted.center.pad", {}, "Paste some lyrics to get started."));
    openPasteDialog();
    return;
  }
  const song = analyzeSong(placeholderSong("custom", custom.title || "Untitled", custom.artist), custom.lyrics, settings());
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
  artistId?: number;
  editable?: boolean;
}

function vizView(page: HTMLElement, opts: VizOptions): { update: (rows: RowData[], complete: boolean) => void } {
  let rows = opts.rows;
  const isAlbum = opts.kind === "album";
  let neuralRun = 0;

  // --- toolbar
  const savedSpacing = cacheGet<number | "fit">(`pref:spacing:${opts.kind}`) ?? "fit";
  const slider = h("input.slider", { type: "range", min: 1.5, max: isAlbum ? 26 : 48, step: 0.5, "aria-label": "Line spacing" }) as HTMLInputElement;
  const fitBtn = h("button.chip", { type: "button", title: "Fit everything in the window" }, "Fit");
  const find = h("input.find", { type: "search", placeholder: "Find a lyric", "aria-label": "Find a lyric" }) as HTMLInputElement;
  const findCount = h("span.find__count", { "aria-live": "polite" });
  const legendHost = h("div.legend-host", {}, legend());
  const engineStatus = h("span.engine-status", { "aria-live": "polite" });

  const help = h(
    "div.help",
    { hidden: !prefs.help },
    h(
      "div.help__col",
      {},
      h("h3", {}, "How to read it"),
      h(
        "p",
        {},
        "Each dot is one line of lyrics, left to right in the order it is sung. When a line comes back, arcs join it to every other time it is sung, so a repeating chorus draws a family of nested arches. Color is the line's mood.",
      ),
    ),
    h(
      "div.help__col",
      {},
      h("h3", {}, "Try it"),
      h(
        "p",
        {},
        "Hover a dot (or tap) to read the line and light up its repeats",
        isAlbum ? ", including the same line in other songs" : "",
        ". Press ",
        h("kbd", {}, "/"),
        " to find a lyric. ",
        isAlbum ? "Scroll sideways through the album and click a title to open a song. " : "Press play to watch the song unfold in time. ",
        "Tune arcs, mood and colors under ",
        h("em", {}, "View"),
        ".",
      ),
    ),
  );
  const helpBtn = h(
    "button.chip.chip--icon",
    {
      type: "button",
      "aria-label": "How to read this",
      "aria-expanded": String(prefs.help),
      onclick: () => {
        help.hidden = !help.hidden;
        helpBtn.setAttribute("aria-expanded", String(!help.hidden));
        prefs.help = !help.hidden;
        savePrefs();
      },
    },
    "?",
  );

  const viewMenu = buildViewMenu({
    onAnalysis: () => {
      rows = rows.map((r) => ({ ...r, songs: r.songs.map((s) => reanalyze(s, settings())) }));
      view.setRows(rows);
      renderBelow();
    },
    onEngine: () => void scoreMood(),
    onPalette: () => {
      scale = scaleFor(prefs.palette);
      view.setScale(scale);
      clear(legendHost);
      legendHost.append(legend());
      renderBelow();
    },
  });

  const toolbar = h(
    "div.toolbar",
    {},
    h(
      "div.toolbar__left",
      {},
      h("a.chip", { href: isAlbum && opts.artistId ? `#/artist/${opts.artistId}` : "#/" }, isAlbum && opts.artistId ? "← Discography" : "← Search"),
      h("label.toolbar__group", {}, h("span.toolbar__label", {}, "Zoom"), slider, fitBtn),
      h("label.toolbar__group.find__wrap", {}, find, findCount),
    ),
    h("div.toolbar__right", {}, engineStatus, legendHost, viewMenu, helpBtn),
  );

  const playerHost = h("div.player-host");
  const vizHost = h("section.viz");
  const below = h("section.below");
  page.append(toolbar, help, vizHost, playerHost, below);

  // --- the drawing
  let sheet: LyricSheet | null = null;
  let player: PlayerPanel | null = null;
  const view = new Waveview(vizHost, {
    clickableTitles: isAlbum,
    onSongClick: (song) => song.trackId && go(`#/song/${song.trackId}`),
    onHover: (hv) => sheet?.highlight(hv ? hv.line : null),
  });
  view.setScale(scale);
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

  // --- mood scoring (VADER is instant; the neural model loads on demand)
  const scoreMood = async () => {
    const run = ++neuralRun;
    const ready = rows.flatMap((r) => r.songs).filter((s) => s.status === "ready");
    if (prefs.engine === "vader") {
      engineStatus.textContent = "";
      rows = rows.map((r) => ({ ...r, songs: r.songs.map((s) => (s.status === "ready" ? { ...s, sentiment: vaderSong(s.lines) } : s)) }));
      view.setRows(rows);
      renderBelow();
      return;
    }
    if (!ready.length) return;
    engineStatus.textContent = "Loading mood model…";
    try {
      for (const s of ready) {
        const scores = await neuralSong(s.lines, (p) => {
          if (run === neuralRun && p.total) engineStatus.textContent = `Downloading mood model ${Math.round((p.loaded / p.total) * 100)}%`;
        });
        if (run !== neuralRun) return;
        engineStatus.textContent = "Scoring mood…";
        rows = rows.map((r) => ({ ...r, songs: r.songs.map((x) => (x.id === s.id ? { ...x, sentiment: scores } : x)) }));
        view.setRows(rows);
      }
      engineStatus.textContent = "";
      renderBelow();
    } catch (e) {
      if (run !== neuralRun) return;
      engineStatus.textContent = "Mood model unavailable, using VADER";
      console.warn("Neural sentiment failed", e);
    }
  };

  // --- below the drawing: player, lyric sheet & stats (song) or summary (album)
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

  if (!isAlbum && rows[0].songs[0].status === "ready") {
    const song = rows[0].songs[0];
    player = new PlayerPanel(song, (line) => {
      view.setPlayhead(line === null ? null : song.id, line);
      sheet?.setCurrent(line);
    });
    playerHost.append(player.el);
  }

  if (prefs.engine === "neural") void scoreMood();

  const onKey = (e: KeyboardEvent) => {
    const tag = document.activeElement?.tagName;
    if (e.key === "/" && tag !== "INPUT" && tag !== "TEXTAREA") {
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
    neuralRun++;
    view.destroy();
    player?.destroy();
    window.removeEventListener("keydown", onKey);
  };

  return {
    update: (next, complete) => {
      rows = next.map((r) => ({ ...r, songs: r.songs.map((s) => reanalyze(s, settings())) }));
      view.setRows(rows);
      if (find.value) updateFind();
      renderBelow();
      if (complete && prefs.engine === "neural") void scoreMood();
    },
  };
}

/** The "View" popover: arcs, near repeats, mood engine, palette. */
function buildViewMenu(cb: { onAnalysis: () => void; onEngine: () => void; onPalette: () => void }): HTMLElement {
  const radio = <T extends string>(name: string, value: T, current: T, label: string, hint: string, onPick: (v: T) => void) => {
    const input = h("input", { type: "radio", name, value }) as HTMLInputElement;
    input.checked = value === current;
    input.addEventListener("change", () => input.checked && onPick(value));
    return h("label.opt", {}, input, h("span.opt__body", {}, h("span.opt__label", {}, label), h("span.opt__hint", {}, hint)));
  };

  const near = h("input", { type: "checkbox" }) as HTMLInputElement;
  near.checked = prefs.near;
  near.addEventListener("change", () => {
    prefs.near = near.checked;
    savePrefs();
    cb.onAnalysis();
  });

  const swatches: HTMLElement[] = PALETTES.map((p) =>
    h(
      "button.swatch",
      {
        type: "button",
        "aria-pressed": String(p.id === prefs.palette),
        title: p.name,
        onclick: () => {
          prefs.palette = p.id;
          savePrefs();
          swatches.forEach((s, i) => s.setAttribute("aria-pressed", String(PALETTES[i].id === p.id)));
          cb.onPalette();
        },
      },
      h("span.swatch__bar", { style: `background:${scaleFor(p.id).gradient()}` }),
      h("span.swatch__name", {}, p.name),
    ),
  );

  const panel = h(
    "div.menu__panel",
    {},
    h("h4", {}, "Arcs"),
    radio("arcs", "pairs", prefs.arcs, "Every pair", "Each line links to every repeat, like the original", (v) => {
      prefs.arcs = v;
      savePrefs();
      cb.onAnalysis();
    }),
    radio("arcs", "next", prefs.arcs, "Next repeat", "A calmer chain from each line to the next time it’s sung", (v) => {
      prefs.arcs = v;
      savePrefs();
      cb.onAnalysis();
    }),
    h("label.opt", {}, near, h("span.opt__body", {}, h("span.opt__label", {}, "Near repeats"), h("span.opt__hint", {}, "Also link lines that are almost the same"))),
    h("h4", {}, "Mood"),
    radio("engine", "vader", prefs.engine, "Fast (VADER)", "Instant rules-based model; handles negation and emphasis", (v) => {
      prefs.engine = v;
      savePrefs();
      cb.onEngine();
    }),
    radio("engine", "neural", prefs.engine, "Accurate (RoBERTa)", "Neural model on your device; ~125 MB download the first time", (v) => {
      prefs.engine = v;
      savePrefs();
      cb.onEngine();
    }),
    h("h4", {}, "Colors"),
    h("div.swatches", {}, swatches),
  );

  const details = h("details.menu", {}, h("summary.chip", {}, "View"), panel);
  document.addEventListener("click", (e) => {
    if (details.open && !details.contains(e.target as Node)) details.open = false;
  });
  return details;
}

function songStats(song: SongData): HTMLElement {
  const rep = song.rep;
  const avg = song.sentiment.reduce((a, b) => a + b, 0) / Math.max(1, song.sentiment.length);
  const top = rep.mostRepeatedLine;
  return h(
    "dl.stats",
    {},
    stat("Lines", String(song.lines.length)),
    stat("Distinct", String(rep.groupSize.length)),
    stat("Repeated", `${Math.round(rep.repeatedShare * 100)}%`),
    stat("Mood", `${avg >= 0 ? "+" : "−"}${Math.abs(avg).toFixed(2)}`, scale.css(Math.max(-1, Math.min(1, avg * 2.5)))),
    top >= 0 ? stat("Most repeated", `“${song.lines[top]}” ×${rep.groupSize[rep.group[top]]}`, undefined, "stat--wide") : null,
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
          "dl.stats.stats--compact",
          {},
          stat("Songs drawn", `${ready.length} / ${r.songs.length}`),
          lines ? stat("Lines", String(lines)) : null,
          lines ? stat("Repeated", `${Math.round((rep / lines) * 100)}%`) : null,
          ranked.length >= 2 ? stat("Most repetitive", `${ranked[0].title} · ${Math.round(ranked[0].rep.repeatedShare * 100)}%`, undefined, "stat--wide") : null,
        ),
        loading || missing
          ? h("p.muted.small", {}, [loading ? `${loading} still loading` : "", missing ? `${missing} without lyrics` : ""].filter(Boolean).join(" · "))
          : null,
      ),
    );
  }
  return wrap;
}

/** Search for another album and stack it underneath, like the original folklore + evermore page. */
function compareBox(ids: number[]): HTMLElement {
  const input = h("input.search__input", { type: "search", placeholder: "Add another album to compare", "aria-label": "Add an album" }) as HTMLInputElement;
  const list = h("ul.compare__list");
  return h(
    "form.compare",
    {
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const q = input.value.trim();
        if (!q) return;
        clear(list);
        list.append(h("li.muted", {}, "Searching…"));
        try {
          const groups = groupAlbumsByArtist(await searchAlbums(q, 15));
          clear(list);
          for (const a of groups.flatMap((g) => g.albums).filter((a) => !ids.includes(a.collectionId))) {
            list.append(
              h(
                "li",
                {},
                h(
                  "button.compare__item",
                  { type: "button", onclick: () => go(`#/album/${[...ids, a.collectionId].join(",")}`) },
                  h("img", { src: artwork(a.artworkUrl100, 100) ?? "", alt: "", width: 40, height: 40 }),
                  h("span", {}, albumTitle(a), h("small", {}, `${a.artistName} · ${year(a.releaseDate)}`)),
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
    h("p.muted.small", {}, "Stack another album underneath to compare eras."),
    h("div.compare__bar", {}, input, h("button.btn", { type: "submit" }, "Search")),
    list,
  );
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
      h("span.muted.small", {}, "Saved only in this browser. Pasted lyrics have no timestamps, so play-along timing is estimated."),
    ),
  );
  return h("div.fix-wrap", {}, message ? h("p.notice", {}, message) : null, details);
}

class LyricSheet {
  readonly el: HTMLElement;
  private items: HTMLElement[] = [];
  private current = -1;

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
        h("span.sheet__dot", { style: `background:${scale.css(song.sentiment[i])}` }),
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
      li.classList.toggle("is-hover", i === line);
      li.classList.toggle("is-repeat", g >= 0 && i !== line && this.song.rep.group[i] === g);
    });
  }

  /** The line being sung during playback. */
  setCurrent(line: number | null): void {
    this.items[this.current]?.classList.remove("is-current");
    this.current = line ?? -1;
    this.items[this.current]?.classList.add("is-current");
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
  const lyrics = h("textarea.paste__text", {
    name: "lyrics",
    rows: 14,
    required: true,
    placeholder: "Paste lyrics here. Blank lines and [Chorus] labels are ignored.",
  }) as HTMLTextAreaElement;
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
