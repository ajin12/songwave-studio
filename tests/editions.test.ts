import { describe, expect, it } from "vitest";
import { dedupeAlbums } from "../src/api/itunes";
import { baseTitle, groupVersions, matchesQuery } from "../src/lib/editions";
import { TAYLOR_SWIFT_ALBUMS } from "./fixtures/taylorSwiftAlbums";

const t = (collectionName: string) => baseTitle({ collectionName });

describe("baseTitle", () => {
  it("strips edition qualifiers", () => {
    expect(t("Midnights (3am Edition / Video Deluxe)")).toBe("Midnights");
    expect(t("folklore (deluxe version)")).toBe("folklore");
    expect(t("Taylor Swift (Bonus Track Version)")).toBe("Taylor Swift");
    expect(t("THE TORTURED POETS DEPARTMENT: THE ANTHOLOGY")).toBe("THE TORTURED POETS DEPARTMENT");
    expect(t("The Life of a Showgirl + “A Look Behind the Curtain”")).toBe("The Life of a Showgirl");
    expect(t("folklore: the long pond studio sessions (from the Disney+ special) [deluxe edition]")).toBe("folklore");
    expect(t("Speak Now - World Tour Live")).toBe("Speak Now");
    expect(t("Taylor Swift Karaoke: Red")).toBe("Red");
    expect(t("Taylor Swift Karaoke (Instrumentals with Background Vocals)")).toBe("Taylor Swift");
    expect(t("willow (dancing witch version (Elvira remix)) - Single")).toBe("willow");
  });

  it("keeps re-recordings and real names", () => {
    expect(t("Red (Taylor’s Version) [+ A Message from Taylor]")).toBe("Red (Taylor’s Version)");
    expect(t("1989 (Taylor's Version) [Deluxe]")).toBe("1989 (Taylor's Version)");
    expect(t("reputation")).toBe("reputation");
    expect(t("Elizabeth Taylor")).toBe("Elizabeth Taylor");
  });
});

describe("groupVersions on Taylor Swift's catalog", () => {
  const groups = groupVersions(dedupeAlbums(TAYLOR_SWIFT_ALBUMS));
  const main = groups.filter((g) => g.kind === "album" && !g.secondary);

  it("shows one entry per studio album and re-recording, newest first", () => {
    expect(main.map((g) => g.main.collectionName)).toEqual([
      "The Life of a Showgirl",
      "THE TORTURED POETS DEPARTMENT",
      "1989 (Taylor's Version)",
      "Speak Now (Taylor's Version)",
      "Midnights",
      "Red (Taylor's Version)",
      "Fearless (Taylor's Version)",
      "evermore",
      "folklore",
      "Lover",
      "reputation",
      "1989",
      "Red",
      "Speak Now",
      "Fearless",
      "Taylor Swift",
    ]);
  });

  it("picks the standard edition and keeps every other one as a version", () => {
    const midnights = main.find((g) => g.title === "Midnights")!;
    expect(midnights.main.trackCount).toBe(13);
    expect(midnights.main.collectionExplicitness).toBe("explicit");
    expect(midnights.versions.map((v) => v.collectionName)).toEqual(
      expect.arrayContaining(["Midnights (3am Edition)", "Midnights (The Til Dawn Edition)", "Midnights (3am Edition / Video Deluxe)"]),
    );
    const speakNow = main.find((g) => g.title === "Speak Now")!;
    expect(speakNow.versions.map((v) => v.collectionName)).toEqual(
      expect.arrayContaining(["Speak Now - World Tour Live", "Taylor Swift Karaoke: Speak Now", "Speak Now (Deluxe Edition)"]),
    );
    expect(main.find((g) => g.title === "Taylor Swift")!.main.trackCount).toBe(11);
  });

  it("loses no releases", () => {
    const deduped = dedupeAlbums(TAYLOR_SWIFT_ALBUMS);
    expect(groups.flatMap((g) => g.versions)).toHaveLength(deduped.length);
  });

  it("keeps live-only and playlist releases out of the main list", () => {
    const hidden = groups.filter((g) => g.secondary).map((g) => g.title);
    expect(hidden).toEqual(expect.arrayContaining(["iTunes Live from SoHo", "reputation Stadium Tour Surprise Song Playlist"]));
  });

  it("collapses single remixes and chapter EPs", () => {
    const opalite = groups.find((g) => g.title === "Opalite")!;
    expect(opalite.main.collectionId).toBe(1874379635);
    expect(opalite.versions).toHaveLength(3); // the two "Opalite - Single" listings are already one
    const chapters = groups.find((g) => g.title === "Fearless (Taylor's Version)" && g.kind === "ep")!;
    expect(chapters.versions).toHaveLength(3);
    expect(groups.find((g) => g.title === "Lover" && g.kind === "single")!.versions).toHaveLength(2);
  });
});

describe("matchesQuery", () => {
  it("matches every word, ignoring case and curly quotes", () => {
    const red = TAYLOR_SWIFT_ALBUMS.find((a) => a.collectionId === 1590368448)!;
    expect(matchesQuery(red, "red taylor's message")).toBe(true);
    expect(matchesQuery(red, "red deluxe")).toBe(false);
  });
});
