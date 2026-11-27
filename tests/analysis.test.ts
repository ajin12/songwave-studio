import { describe, expect, it } from "vitest";
import { normalizeLine, parseLyrics } from "../src/lib/lyrics";
import { analyzeRepetition, similarity } from "../src/lib/repetition";
import { lineSentiment } from "../src/lib/sentiment";
import { SENTIMENT_SCALE } from "../src/lib/color";
import { cleanTitle } from "../src/api/lrclib";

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
  const rep = analyzeRepetition(lines);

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
