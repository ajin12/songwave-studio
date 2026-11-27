/**
 * Song search, album track listings and cover art from the iTunes Search API.
 * https://performance-partners.apple.com/search-api
 *
 * Free, no API key, no account. It does not reliably send CORS headers, so we
 * call it with JSONP (its documented `callback` parameter), which works from
 * any static site. Apple asks for roughly 20 calls per minute at most, so
 * results are cached locally.
 */
import { cacheGet, cacheSet } from "./cache";

const BASE = "https://itunes.apple.com";

export interface Track {
  trackId: number;
  trackName: string;
  artistName: string;
  artistId?: number;
  previewUrl?: string;
  collectionId: number;
  collectionName: string;
  artworkUrl100?: string;
  trackTimeMillis?: number;
  trackNumber?: number;
  discNumber?: number;
  releaseDate?: string;
}

export interface Album {
  collectionId: number;
  collectionName: string;
  artistName: string;
  artistId?: number;
  collectionExplicitness?: string;
  artworkUrl100?: string;
  releaseDate?: string;
  trackCount?: number;
}

let jsonpSeq = 0;

function jsonp<T>(url: string, timeoutMs = 12_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const name = `__songwave_jsonp_${Date.now()}_${jsonpSeq++}`;
    const script = document.createElement("script");
    const w = window as unknown as Record<string, unknown>;
    const cleanup = () => {
      clearTimeout(timer);
      delete w[name];
      script.remove();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The music catalog took too long to answer."));
    }, timeoutMs);
    w[name] = (data: T) => {
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("Couldn't reach the music catalog."));
    };
    script.src = `${url}${url.includes("?") ? "&" : "?"}callback=${name}`;
    document.head.appendChild(script);
  });
}

async function cached<T>(key: string, url: string): Promise<T> {
  const hit = cacheGet<T>(key);
  if (hit) return hit;
  const data = await jsonp<T>(url);
  cacheSet(key, data, 7);
  return data;
}

interface Results<T> {
  resultCount: number;
  results: T[];
}

export async function searchSongs(term: string, limit = 18): Promise<Track[]> {
  const q = new URLSearchParams({ term, media: "music", entity: "song", limit: String(limit) });
  const data = await cached<Results<Track & { wrapperType: string }>>(`it:song:${term.toLowerCase()}`, `${BASE}/search?${q}`);
  return data.results.filter((r) => r.wrapperType === "track");
}

export async function searchAlbums(term: string, limit = 30): Promise<Album[]> {
  const q = new URLSearchParams({ term, media: "music", entity: "album", limit: String(limit) });
  const data = await cached<Results<Album & { wrapperType: string }>>(`it:album:${term.toLowerCase()}`, `${BASE}/search?${q}`);
  return data.results.filter((r) => r.wrapperType === "collection");
}

export async function lookupTrack(trackId: number): Promise<Track | undefined> {
  const data = await cached<Results<Track & { wrapperType: string }>>(`it:track:${trackId}`, `${BASE}/lookup?id=${trackId}`);
  return data.results.find((r) => r.wrapperType === "track");
}

export async function lookupAlbum(collectionId: number): Promise<{ album: Album; tracks: Track[] }> {
  const data = await cached<Results<(Album | Track) & { wrapperType: string; kind?: string }>>(
    `it:albumtracks:${collectionId}`,
    `${BASE}/lookup?id=${collectionId}&entity=song&limit=200`,
  );
  const album = data.results.find((r) => r.wrapperType === "collection") as Album | undefined;
  if (!album) throw new Error("Album not found.");
  const tracks = (data.results.filter((r) => r.wrapperType === "track" && (!r.kind || r.kind === "song")) as Track[]).sort(
    (a, b) => (a.discNumber ?? 1) - (b.discNumber ?? 1) || (a.trackNumber ?? 0) - (b.trackNumber ?? 0),
  );
  return { album, tracks };
}

export interface Artist {
  artistId: number;
  artistName: string;
  primaryGenreName?: string;
}

export async function searchArtists(term: string, limit = 5): Promise<Artist[]> {
  const q = new URLSearchParams({ term, media: "music", entity: "musicArtist", limit: String(limit) });
  const data = await cached<Results<Artist & { wrapperType: string }>>(`it:artist:${term.toLowerCase()}`, `${BASE}/search?${q}`);
  return data.results.filter((r) => r.wrapperType === "artist");
}

export async function lookupArtistAlbums(artistId: number): Promise<{ artist: Artist; albums: Album[] }> {
  const data = await cached<Results<(Album | Artist) & { wrapperType: string }>>(
    `it:artistalbums:${artistId}`,
    `${BASE}/lookup?id=${artistId}&entity=album&limit=200`,
  );
  const artist = data.results.find((r) => r.wrapperType === "artist") as Artist | undefined;
  if (!artist) throw new Error("Artist not found.");
  const albums = data.results.filter((r) => r.wrapperType === "collection") as Album[];
  return { artist, albums: sortAlbums(dedupeAlbums(albums)) };
}

export type AlbumKind = "album" | "ep" | "single";

export function albumKind(a: Album): AlbumKind {
  if (/\s-\s*single$/i.test(a.collectionName) || (a.trackCount ?? 99) <= 3) return "single";
  if (/\s-\s*ep$/i.test(a.collectionName) || (a.trackCount ?? 99) <= 6) return "ep";
  return "album";
}

/** Display name without the " - Single" / " - EP" suffix. */
export function albumTitle(a: Album): string {
  return a.collectionName.replace(/\s-\s*(single|ep)$/i, "");
}

/** Newest first; ties broken by name so the order is stable. */
export function sortAlbums<T extends Album>(albums: T[]): T[] {
  return [...albums].sort(
    (a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") || a.collectionName.localeCompare(b.collectionName),
  );
}

/** iTunes lists clean and explicit editions separately; keep one (explicit wins). */
export function dedupeAlbums<T extends Album>(albums: T[]): T[] {
  const best = new Map<string, T>();
  for (const a of albums) {
    const key = `${a.artistId ?? a.artistName}|${a.collectionName.toLowerCase()}|${(a.releaseDate ?? "").slice(0, 4)}`;
    const prev = best.get(key);
    if (!prev || (prev.collectionExplicitness !== "explicit" && a.collectionExplicitness === "explicit")) best.set(key, a);
  }
  return albums.filter((a) => [...best.values()].includes(a));
}

/**
 * Album search results grouped by artist (in relevance order of each
 * artist's best hit), newest first within each artist.
 */
export function groupAlbumsByArtist(albums: Album[]): { artistId?: number; artistName: string; albums: Album[] }[] {
  const groups = new Map<string, { artistId?: number; artistName: string; albums: Album[] }>();
  for (const a of dedupeAlbums(albums)) {
    const key = String(a.artistId ?? a.artistName);
    if (!groups.has(key)) groups.set(key, { artistId: a.artistId, artistName: a.artistName, albums: [] });
    groups.get(key)!.albums.push(a);
  }
  return [...groups.values()].map((g) => ({ ...g, albums: sortAlbums(g.albums) }));
}

/** iTunes artwork URLs embed their size; ask for a larger square. */
export function artwork(url: string | undefined, size = 300): string | undefined {
  return url?.replace(/\/\d+x\d+(bb)?\.(jpg|png|webp)$/i, `/${size}x${size}bb.jpg`);
}

export function year(date?: string): string {
  return date ? date.slice(0, 4) : "";
}
