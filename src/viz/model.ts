import { analyzeRepetition, type ArcMode, type Repetition } from "../lib/repetition";
import { parseLyrics } from "../lib/lyrics";
import { vaderSong } from "../lib/sentiment";
import { parseLrc } from "../api/lrclib";

export type SongStatus = "loading" | "ready" | "missing" | "instrumental" | "error";

export interface SongData {
  id: string;
  title: string;
  artist: string;
  trackId?: number;
  durationSec?: number;
  status: SongStatus;
  lines: string[];
  /** Start time in seconds of each line, when timestamped lyrics exist. */
  times?: number[];
  sentiment: number[];
  rep: Repetition;
  raw?: string;
  synced?: string | null;
  error?: string;
}

export interface RowData {
  id: string;
  title: string;
  subtitle: string;
  cover?: string;
  songs: SongData[];
}

export interface AnalysisSettings {
  similarity: number;
  arcs: ArcMode;
}

const EMPTY = analyzeRepetition([]);

export function placeholderSong(id: string, title: string, artist: string, trackId?: number, durationSec?: number): SongData {
  return { id, title, artist, trackId, durationSec, status: "loading", lines: [], sentiment: [], rep: EMPTY };
}

/**
 * Fill a song from lyric text: parse lines, find repeats, score sentiment.
 * When timestamped (LRC) lyrics are available they define the lines, so every
 * dot knows when it is sung.
 */
export function analyzeSong(song: SongData, raw: string, settings: AnalysisSettings, synced?: string | null): SongData {
  let lines = parseLyrics(raw);
  let times: number[] | undefined;
  if (synced) {
    const timed = parseLrc(synced).filter((t) => parseLyrics(t.text).length > 0);
    // Only trust the timestamps if they cover roughly the same lyrics.
    if (timed.length >= Math.max(4, lines.length * 0.7)) {
      lines = timed.map((t) => parseLyrics(t.text)[0]);
      times = timed.map((t) => t.time);
    }
  }
  return {
    ...song,
    raw,
    synced,
    status: lines.length ? "ready" : "missing",
    lines,
    times,
    sentiment: vaderSong(lines),
    rep: analyzeRepetition(lines, { similarity: settings.similarity, arcs: settings.arcs }),
  };
}

export function reanalyze(song: SongData, settings: AnalysisSettings): SongData {
  if (song.status !== "ready") return song;
  return { ...song, rep: analyzeRepetition(song.lines, { similarity: settings.similarity, arcs: settings.arcs }) };
}
