import { analyzeRepetition, type Repetition } from "../lib/repetition";
import { parseLyrics } from "../lib/lyrics";
import { songSentiment } from "../lib/sentiment";

export type SongStatus = "loading" | "ready" | "missing" | "instrumental" | "error";

export interface SongData {
  id: string;
  title: string;
  artist: string;
  trackId?: number;
  status: SongStatus;
  lines: string[];
  sentiment: number[];
  rep: Repetition;
  raw?: string;
  error?: string;
}

export interface RowData {
  id: string;
  title: string;
  subtitle: string;
  cover?: string;
  songs: SongData[];
}

const EMPTY = analyzeRepetition([]);

export function placeholderSong(id: string, title: string, artist: string, trackId?: number): SongData {
  return { id, title, artist, trackId, status: "loading", lines: [], sentiment: [], rep: EMPTY };
}

/** Fill a song from raw lyric text: parse lines, find repeats, score sentiment. */
export function analyzeSong(song: SongData, raw: string, similarity = 1): SongData {
  const lines = parseLyrics(raw);
  return {
    ...song,
    raw,
    status: lines.length ? "ready" : "missing",
    lines,
    sentiment: songSentiment(lines),
    rep: analyzeRepetition(lines, { similarity }),
  };
}

export function reanalyze(song: SongData, similarity: number): SongData {
  if (song.status !== "ready") return song;
  return { ...song, rep: analyzeRepetition(song.lines, { similarity }) };
}
