import { describe, expect, it } from "vitest";
import { dedupeAlbums, type Album } from "../src/api/itunes";
import { groupVersions } from "../src/lib/editions";

/** Build a discography from [title, year, tracks, explicitness?] rows. */
function disco(artistName: string, rows: [string, string, number, string?][]): Album[] {
  return rows.map(([collectionName, y, trackCount, e], i) => ({
    collectionId: i + 1,
    collectionName,
    artistName,
    artistId: 1,
    releaseDate: `${y}-01-01T08:00:00Z`,
    trackCount,
    collectionExplicitness: e ?? "notExplicit",
  }));
}

/** The default artist view: album groups that aren't live-only, newest first. */
function mainAlbums(albums: Album[]): string[] {
  return groupVersions(dedupeAlbums(albums))
    .filter((g) => g.kind === "album" && !g.secondary)
    .map((g) => g.main.collectionName);
}

describe("version grouping across artists", () => {
  it("folds remasters, anniversary and super deluxe editions (classic rock)", () => {
    const albums = disco("The Beatles", [
      ["Abbey Road", "1969", 17],
      ["Abbey Road (Remastered)", "1969", 17],
      ["Abbey Road (Super Deluxe Edition)", "2019", 40],
      ["Abbey Road (2019 Mix)", "2019", 17],
      ["Sgt. Pepper's Lonely Hearts Club Band (Remastered)", "1967", 13],
      ["Sgt. Pepper's Lonely Hearts Club Band (50th Anniversary Edition)", "2017", 13],
      ["Revolver (Remastered 2009)", "1966", 14],
      ["Revolver - Remastered 2022", "2022", 14],
      ["Live At The Hollywood Bowl", "2016", 17],
      ["1 (Remastered)", "2000", 27],
    ]);
    expect(mainAlbums(albums)).toEqual(["1 (Remastered)", "Abbey Road", "Sgt. Pepper's Lonely Hearts Club Band (Remastered)", "Revolver (Remastered 2009)"]);
  });

  it("folds clean/explicit and deluxe editions (hip-hop)", () => {
    const albums = disco("Kendrick Lamar", [
      ["DAMN.", "2017", 14, "explicit"],
      ["DAMN.", "2017", 14, "cleaned"],
      ["DAMN. COLLECTORS EDITION.", "2017", 14, "explicit"],
      ["good kid, m.A.A.d city (Deluxe)", "2012", 17, "explicit"],
      ["good kid, m.A.A.d city", "2012", 12, "explicit"],
      ["To Pimp A Butterfly", "2015", 16, "explicit"],
      ["GNX", "2024", 12, "explicit"],
    ]);
    expect(mainAlbums(albums)).toEqual(["GNX", "DAMN.", "To Pimp A Butterfly", "good kid, m.A.A.d city"]);
  });

  it("folds deluxe and bonus-track editions and keeps symbol titles (pop)", () => {
    const albums = disco("Ed Sheeran", [
      ["+", "2011", 12],
      ["+ (Deluxe Edition)", "2011", 16],
      ["x (Deluxe Edition)", "2014", 16],
      ["x", "2014", 12],
      ["÷ (Deluxe)", "2017", 16],
      ["÷", "2017", 12],
      ["No.6 Collaborations Project", "2019", 15],
      ["= (Tour Edition)", "2022", 19],
      ["=", "2021", 14],
    ]);
    expect(mainAlbums(albums)).toEqual(["=", "No.6 Collaborations Project", "÷", "x", "+"]);
  });

  it("keeps albums whose names merely contain edition words", () => {
    const albums = disco("Various", [
      ["Live Through This", "1994", 12],
      ["Stripped", "2002", 20],
      ["Special", "2022", 12],
      ["Collection of Sorrows", "2010", 9],
      ["(What's the Story) Morning Glory?", "1995", 12],
      ["Live at Wembley", "2005", 14],
      ["MTV Unplugged in New York", "1994", 14],
    ]);
    expect(mainAlbums(albums)).toEqual(["Special", "Collection of Sorrows", "Stripped", "(What's the Story) Morning Glory?", "Live Through This"]);
  });

  it("treats songs with credits as one single", () => {
    const groups = groupVersions(
      disco("Dua Lipa", [
        ["Levitating (feat. DaBaby) - Single", "2020", 1],
        ["Levitating (The Blessed Madonna Remix) - Single", "2020", 1],
        ["Levitating - Single", "2020", 1],
        ["Levitating (Sped Up) - Single", "2023", 1],
        ["Future Nostalgia (The Moonlight Edition)", "2021", 25],
        ["Future Nostalgia", "2020", 11],
      ]),
    );
    const levitating = groups.find((g) => g.title === "Levitating")!;
    expect(levitating.main.collectionName).toBe("Levitating - Single");
    expect(levitating.versions).toHaveLength(4);
    expect(groups.filter((g) => g.kind === "album").map((g) => g.main.collectionName)).toEqual(["Future Nostalgia"]);
  });

  it("still shows something for an artist with only live albums", () => {
    const groups = groupVersions(disco("Band", [["Live at the Fillmore", "1970", 10], ["Live in Tokyo", "1972", 10]]));
    expect(groups.every((g) => g.secondary)).toBe(true);
  });
});
