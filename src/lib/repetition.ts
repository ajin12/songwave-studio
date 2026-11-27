/**
 * Repetition analysis, computed at runtime from the lyric lines.
 *
 * Every line gets a group id; lines that say the same thing share a group.
 * Arcs can either join every pair of occurrences (the original sketch's
 * behaviour: each line drew an arc to each of its repeats) or only each
 * occurrence to the next one, as in Martin Wattenberg's "Shape of Song".
 */
import { normalizeLine } from "./lyrics";

export interface Arc {
  from: number; // line index of the earlier occurrence
  to: number; // line index of the later occurrence
  group: number;
}

export interface Repetition {
  /** Normalized comparison key per line. */
  keys: string[];
  /** Group id per line (lines in the same group are repeats of each other). */
  group: number[];
  /** Number of lines in each group, indexed by group id. */
  groupSize: number[];
  /** Ordinal of each line within its group (0 = first time it is sung). */
  occurrence: number[];
  arcs: Arc[];
  /** Share of lines that belong to a repeated group (0..1). */
  repeatedShare: number;
  /** Index of the first line of the most repeated group, or -1. */
  mostRepeatedLine: number;
}

export interface RepetitionOptions {
  /**
   * Also link lines that are nearly identical ("I knew you were trouble" /
   * "I knew you were trouble when you walked in"). Similarity is a 0..1
   * edit-distance ratio; 1 means exact matches only.
   */
  similarity?: number;
  /** "pairs": every occurrence to every other (default). "next": a chain. */
  arcs?: ArcMode;
}

export type ArcMode = "pairs" | "next";

export function analyzeRepetition(lines: string[], opts: RepetitionOptions = {}): Repetition {
  const threshold = opts.similarity ?? 1;
  const keys = lines.map(normalizeLine);
  const group: number[] = [];
  const canon: string[] = []; // representative key per group
  const exact = new Map<string, number>();

  for (const key of keys) {
    let g = exact.get(key);
    if (g === undefined && threshold < 1 && key.length > 0) {
      let best = -1;
      let bestScore = threshold;
      for (let i = 0; i < canon.length; i++) {
        const s = similarity(key, canon[i]);
        if (s >= bestScore) {
          bestScore = s;
          best = i;
        }
      }
      if (best >= 0) g = best;
    }
    if (g === undefined) {
      g = canon.length;
      canon.push(key);
    }
    exact.set(key, g);
    group.push(g);
  }

  const groupSize = new Array<number>(canon.length).fill(0);
  const occurrence: number[] = [];
  for (const g of group) occurrence.push(groupSize[g]++);

  const arcs: Arc[] = [];
  const seen = new Map<number, number[]>();
  group.forEach((g, i) => {
    const prev = seen.get(g) ?? [];
    if (prev.length) {
      if (opts.arcs === "next") arcs.push({ from: prev[prev.length - 1], to: i, group: g });
      else for (const p of prev) arcs.push({ from: p, to: i, group: g });
    }
    prev.push(i);
    seen.set(g, prev);
  });

  let repeated = 0;
  let top = -1;
  for (let i = 0; i < group.length; i++) {
    const size = groupSize[group[i]];
    if (size > 1) repeated++;
    if (size > 1 && (top < 0 || size > groupSize[group[top]])) top = i;
  }

  return {
    keys,
    group,
    groupSize,
    occurrence,
    arcs,
    repeatedShare: lines.length ? repeated / lines.length : 0,
    mostRepeatedLine: top,
  };
}

/** 1 - normalized Levenshtein distance. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  // Quick reject: lengths too different to ever pass a high threshold.
  if (Math.abs(a.length - b.length) / max > 0.5) return 1 - Math.abs(a.length - b.length) / max;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[b.length] / max;
}
