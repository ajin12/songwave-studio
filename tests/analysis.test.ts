import { describe, expect, it } from "vitest";
import { normalizeLine, parseLyrics } from "../src/lib/lyrics";
import { analyzeRepetition, similarity } from "../src/lib/repetition";
import { vaderScore as lineSentiment } from "../src/lib/sentiment";
import { scaleFor } from "../src/lib/color";
import { cleanTitle, parseLrc } from "../src/api/lrclib";
import { dedupeAlbums, groupAlbumsByArtist, sortAlbums, albumKind, type Album } from "../src/api/itunes";
import { lineAt } from "../src/player/player";

const SENTIMENT_SCALE = scaleFor("original");

describe("parseLyrics", () => {
  it("drops blanks, section labels and LRC timestamps", () => {
    const raw = "[Verse 1]\nHello there\n\n(Chorus)\n[00:12.34] Shake it off\nBridge:\n  spaced   out  \n";
    expect(parseLyrics(raw)).toEqual(["Hello there", "Shake it off", "spaced out"]);
  });
});

describe("normalizeLine", () => {
  it("ignores case, punctuation, accents and curly quotes", () => {
    expect(normalizeLine("Shake it off!")).toBe(normalizeLine("shake it off"));
    expect(normalizeLine("Don’t   blame me")).toBe("don't blame me");
    expect(normalizeLine("Café, oh")).toBe("cafe oh");
  });
});

describe("analyzeRepetition", () => {
  const lines = ["a b", "c d", "A b!", "e", "a b"];
  const rep = analyzeRepetition(lines, { arcs: "next" });

  it("groups repeated lines", () => {
    expect(rep.group).toEqual([0, 1, 0, 2, 0]);
    expect(rep.groupSize).toEqual([3, 1, 1]);
    expect(rep.occurrence).toEqual([0, 0, 1, 0, 2]);
  });

  it("links each occurrence to the next one", () => {
    expect(rep.arcs).toEqual([
      { from: 0, to: 2, group: 0 },
      { from: 2, to: 4, group: 0 },
    ]);
  });

  it("links every pair of occurrences by default, like the original sketch", () => {
    expect(analyzeRepetition(lines).arcs).toEqual([
      { from: 0, to: 2, group: 0 },
      { from: 0, to: 4, group: 0 },
      { from: 2, to: 4, group: 0 },
    ]);
  });

  it("reports the share of repeated lines and the top line", () => {
    expect(rep.repeatedShare).toBeCloseTo(3 / 5);
    expect(rep.mostRepeatedLine).toBe(0);
  });

  it("optionally links near repeats", () => {
    const near = ["I knew you were trouble", "something else", "I knew you were trouble when"];
    expect(analyzeRepetition(near).arcs).toHaveLength(0);
    expect(analyzeRepetition(near, { similarity: 0.8 }).arcs).toHaveLength(1);
  });

  it("handles empty input", () => {
    const empty = analyzeRepetition([]);
    expect(empty.arcs).toEqual([]);
    expect(empty.repeatedShare).toBe(0);
    expect(empty.mostRepeatedLine).toBe(-1);
  });
});

describe("similarity", () => {
  it("is 1 for equal strings and lower for different ones", () => {
    expect(similarity("abc", "abc")).toBe(1);
    expect(similarity("kitten", "sitting")).toBeCloseTo(1 - 3 / 7);
  });
});

describe("lineSentiment", () => {
  it("stays in -1..1 with the right sign", () => {
    expect(lineSentiment("I love you, you are wonderful")).toBeGreaterThan(0.5);
    expect(lineSentiment("I hate this terrible awful day")).toBeLessThan(-0.5);
    expect(lineSentiment("I am not happy")).toBeLessThan(0); // negation
    expect(lineSentiment("the table is by the door")).toBe(0);
    for (const s of ["love love love love love love", "hate hate hate hate hate"]) {
      expect(Math.abs(lineSentiment(s))).toBeLessThanOrEqual(1);
    }
  });
});

describe("SENTIMENT_SCALE", () => {
  it("maps the ends and middle to the original palette", () => {
    expect(SENTIMENT_SCALE.rgb(-1)).toEqual([255, 82, 88]);
    expect(SENTIMENT_SCALE.rgb(0)).toEqual([235, 235, 235]);
    expect(SENTIMENT_SCALE.rgb(5)).toEqual([0, 157, 255]);
    expect(SENTIMENT_SCALE.rgb(NaN)).toEqual([235, 235, 235]);
  });
});

describe("cleanTitle", () => {
  it("strips features and remaster suffixes", () => {
    expect(cleanTitle("Exile (feat. Bon Iver)")).toBe("Exile");
    expect(cleanTitle("Yesterday - Remastered 2009")).toBe("Yesterday");
    expect(cleanTitle("All Too Well (10 Minute Version) (Taylor's Version)")).toBe("All Too Well (10 Minute Version) (Taylor's Version)");
  });
});

describe("parseLrc", () => {
  it("reads timestamps and skips blank gaps", () => {
    const lrc = "[00:01.50] First line\n[00:04.00]\n[00:05.25] Second\n[01:02.00] ♪\n[01:10.10] Third";
    expect(parseLrc(lrc)).toEqual([
      { time: 1.5, text: "First line" },
      { time: 5.25, text: "Second" },
      { time: 70.1, text: "Third" },
    ]);
  });
});

describe("lineAt", () => {
  it("finds the line being sung", () => {
    const t = [1, 5, 9];
    expect(lineAt(t, 0)).toBe(-1);
    expect(lineAt(t, 1)).toBe(0);
    expect(lineAt(t, 6)).toBe(1);
    expect(lineAt(t, 100)).toBe(2);
  });
});

describe("album ordering", () => {
  const a = (id: number, name: string, date: string, extra: Partial<Album> = {}): Album => ({
    collectionId: id,
    collectionName: name,
    artistName: "T",
    artistId: 1,
    releaseDate: date,
    trackCount: 12,
    ...extra,
  });

  it("sorts newest first", () => {
    const out = sortAlbums([a(1, "Fearless", "2008-11-11"), a(2, "Midnights", "2022-10-21"), a(3, "Red", "2012-10-22")]);
    expect(out.map((x) => x.collectionName)).toEqual(["Midnights", "Red", "Fearless"]);
  });

  it("keeps one of clean/explicit duplicates", () => {
    const out = dedupeAlbums([
      a(1, "Lover", "2019-08-23", { collectionExplicitness: "notExplicit" }),
      a(2, "Lover", "2019-08-23", { collectionExplicitness: "explicit" }),
    ]);
    expect(out.map((x) => x.collectionId)).toEqual([2]);
  });

  it("groups search results by artist", () => {
    const g = groupAlbumsByArtist([a(1, "Red", "2012-10-22"), a(2, "X", "2020-01-01", { artistId: 2, artistName: "U" }), a(3, "1989", "2014-10-27")]);
    expect(g.map((x) => x.artistName)).toEqual(["T", "U"]);
    expect(g[0].albums.map((x) => x.collectionName)).toEqual(["1989", "Red"]);
  });

  it("tells albums from singles", () => {
    expect(albumKind(a(1, "Cruel Summer - Single", "2023-01-01", { trackCount: 1 }))).toBe("single");
    expect(albumKind(a(1, "folklore", "2020-07-24"))).toBe("album");
  });
});
