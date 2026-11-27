/**
 * Turning raw lyric text into clean, comparable lines.
 */

/** Section markers such as "[Chorus]", "(Verse 2)", "Bridge:", "[Pre-Chorus: Taylor Swift]". */
const SECTION_RE =
  /^[\[(]?\s*(intro|outro|verse|chorus|pre-?chorus|post-?chorus|bridge|hook|refrain|interlude|breakdown|instrumental|spoken|repeat|x\d+)\b[^\])]*[\])]?\s*:?\s*$/i;

/** LRC timestamps, e.g. "[01:23.45]". */
const TIMESTAMP_RE = /\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g;

/** Split raw lyrics into displayable lines: trimmed, no blanks, no section headers. */
export function parseLyrics(raw: string): string[] {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(TIMESTAMP_RE, "")
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 0 && !SECTION_RE.test(l) && !/^\[.*\]$/.test(l));
}

/**
 * A comparison key for a line: case, accents, curly quotes and punctuation are
 * ignored, so "Shake it off!" and "shake it off" count as the same line.
 */
export function normalizeLine(line: string): string {
  return line
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/(^|\s)'+|'+(?=\s|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
