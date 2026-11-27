/**
 * Lyrics from LRCLIB (https://lrclib.net), a free, open, community-built
 * lyrics database. No API key, CORS enabled, so it works from a static site.
 *
 * Licensing note: song lyrics are copyrighted by their writers/publishers.
 * LRCLIB is community-contributed, not a licensed provider, so Songwave
 * fetches lyrics on demand in the visitor's browser and never stores or
 * redistributes them server-side (only a local browser cache). For a
 * commercial deployment, swap this module for a licensed provider
 * (e.g. Musixmatch or LyricFind); everything else only needs `string[]`.
 */
import { cacheGet, cacheSet } from "./cache";

const BASE = "https://lrclib.net/api";

interface LrclibRecord {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  plainLyrics: string | null;
  syncedLyrics: string | null;
}

export interface LyricsResult {
  text: string | null; // null when nothing was found
  /** LRC text with [mm:ss.xx] timestamps per line, when LRCLIB has it. */
  synced?: string | null;
  instrumental: boolean;
  source?: string;
}

export interface LyricsQuery {
  track: string;
  artist: string;
  album?: string;
  durationSec?: number;
}

/** "Song (feat. X) - Remastered 2011" -> "Song". */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(.*remaster.*|.*version.*|live.*|mono|stereo|single.*|radio edit.*)$/i, "")
    .trim();
}

function textOf(r: LrclibRecord): string | null {
  return r.plainLyrics || r.syncedLyrics || null;
}

function fromRecord(r: LrclibRecord): LyricsResult {
  return { text: textOf(r), synced: r.syncedLyrics || null, instrumental: r.instrumental, source: "LRCLIB" };
}

async function getJson<T>(url: string): Promise<T | undefined> {
  const res = await fetch(url);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Lyrics service error (${res.status}).`);
  return (await res.json()) as T;
}

export async function fetchLyrics(q: LyricsQuery): Promise<LyricsResult> {
  const cacheKey = `lrc2:${q.artist}|${q.track}|${q.album ?? ""}`.toLowerCase();
  const hit = cacheGet<LyricsResult>(cacheKey);
  if (hit) return hit;

  let result: LyricsResult = { text: null, instrumental: false };

  // 1. Exact signature match (LRCLIB matches duration within +/- 2s).
  if (q.album && q.durationSec) {
    const p = new URLSearchParams({
      track_name: q.track,
      artist_name: q.artist,
      album_name: q.album,
      duration: String(Math.round(q.durationSec)),
    });
    const rec = await getJson<LrclibRecord>(`${BASE}/get?${p}`).catch(() => undefined);
    if (rec && (textOf(rec) || rec.instrumental)) {
      result = fromRecord(rec);
    }
  }

  // 2. Search, trying the raw title then a cleaned one; prefer the closest duration.
  if (!result.text && !result.instrumental) {
    const titles = [...new Set([q.track, cleanTitle(q.track)])];
    for (const t of titles) {
      const p = new URLSearchParams({ track_name: t, artist_name: q.artist });
      const recs = (await getJson<LrclibRecord[]>(`${BASE}/search?${p}`)) ?? [];
      const withText = recs.filter((r) => textOf(r));
      if (withText.length) {
        // Closest duration wins; among near-ties prefer records with timestamps.
        const cost = (r: LrclibRecord) =>
          (q.durationSec ? Math.abs(r.duration - q.durationSec) : 0) + (r.syncedLyrics ? 0 : 1.5);
        const best = withText.reduce((a, b) => (cost(a) <= cost(b) ? a : b));
        result = fromRecord(best);
        break;
      }
      if (recs.some((r) => r.instrumental)) {
        result = { text: null, instrumental: true, source: "LRCLIB" };
        break;
      }
    }
  }

  cacheSet(cacheKey, result, result.text ? 30 : 1);
  return result;
}

export interface TimedLine {
  time: number; // seconds
  text: string;
}

/** Parse LRC ("[01:02.34] line") into timed lines, skipping blank/instrumental gaps. */
export function parseLrc(lrc: string): TimedLine[] {
  const out: TimedLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,2}):(\d{2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
    if (!text || /^[♪♫\s]*$/.test(text)) continue;
    for (const m of stamps) out.push({ time: Number(m[1]) * 60 + Number(m[2].replace(":", ".")), text });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Lyrics a visitor pasted for a specific catalog track, kept in their browser. */
export function savePastedLyrics(trackId: number, text: string): void {
  cacheSet(`pasted:${trackId}`, text, 0);
}

export function pastedLyrics(trackId: number): string | undefined {
  return cacheGet<string>(`pasted:${trackId}`);
}
