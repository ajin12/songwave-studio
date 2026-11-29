/**
 * Collapse the many editions of one album (deluxe, platinum, 3am, video
 * deluxe, karaoke, radio specials, clean/explicit…) into a single entry.
 *
 * iTunes has no "master release" id or edition field, so versions are
 * grouped by title: qualifiers such as "(Deluxe Edition)", "[+ A Message
 * from Taylor]", ": THE ANTHOLOGY" or " - World Tour Live" are stripped to
 * find the base title. Re-recordings like "(Taylor's Version)" are kept in
 * the base title, so they stay separate albums in the main discography.
 */
import { albumKind, albumTitle, type Album, type AlbumKind } from "../api/itunes";

/** Words that mark a parenthetical or suffix as an edition, not part of the name. */
const QUALIFIER =
  /\b(deluxe|edition|version|remaster(ed)?|remix(es|ed)?|mix|expanded|anniversary|bonus|special|platinum|super|legacy|collector['’]?s|complete|explicit|clean|mono|stereo|live|unplugged|acoustic|piano|orchestral|instrumentals?|a ?cappella|extended|edit|demo|video|bundle|commentary|sessions?|karaoke|reissue|collection|anthology|encore|recorded|performance|soundtrack|original|stripped|chapter|track by track|sped up|slowed|reverb|international|japan(ese)?|itunes|spotify|amazon)(?=\W|$)/i;

/** Parentheticals that open like this are credits or sources: "(feat. …)", "(with …)", "(From "Toy Story 5")". */
const LEADING = /^(feat\.?|ft\.|featuring|featured|with|from|prod\.?|produced)(?=\W|$)/i;

/** "(Taylor's Version)" and the like: a re-recording, which is its own album. */
const REREC = /^[\p{L}\p{N} .-]{1,30}['’]s version$/iu;

/**
 * Releases that are performances or companions rather than the album. Inside
 * a qualifier ("(Live)", " - World Tour Live") these words count; in the
 * name itself only unmistakable phrases do, so "Live Through This" or
 * Christina Aguilera's "Stripped" stay studio albums.
 */
const SECONDARY_QUALIFIER = /\b(live|unplugged|karaoke|sessions?|tour|stripped|playlist|radio release)\b/i;
const SECONDARY_NAME = /\b(karaoke|playlist|unplugged|live (at|from|in|on)|in concert|peel sessions|radio release)\b/i;

function isQualifier(text: string): boolean {
  const t = text.trim();
  if (REREC.test(t)) return false;
  return t.startsWith("+") || LEADING.test(t) || QUALIFIER.test(t);
}

/** The qualifier segments of a title: (…), […], and ": …" / " - …" tails. */
function qualifierSegments(title: string): string[] {
  const out: string[] = [];
  for (const m of title.matchAll(/[([]([^()[\]]*)[)\]]/g)) out.push(m[1]);
  const tail = title.match(/(?::|\s-)\s+([^:]*)$/);
  if (tail) out.push(tail[1]);
  return out.filter(isQualifier);
}

/** The title with edition qualifiers removed, e.g. "Midnights (3am Edition)" → "Midnights". */
export function baseTitle(a: Pick<Album, "collectionName">): string {
  let s = albumTitle(a as Album).trim();
  // " + Acoustic Collection", ' + “A Look Behind the Curtain”'
  s = s.replace(/\s+\+\s.*$/, "");
  // (…) and […] qualifiers, innermost first so nested ones peel off
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/\s*[([]([^()[\]]*)[)\]]/g, (m, inner: string) => (isQualifier(inner) ? "" : m));
  }
  // "Taylor Swift Karaoke: Red" → "Red"; "Taylor Swift Karaoke" → "Taylor Swift"
  const karaoke = s.match(/^(.*?)\s*\bkaraoke\b\s*:?\s*(.*)$/i);
  if (karaoke) s = karaoke[2] || karaoke[1];
  // ": THE ANTHOLOGY", ": the long pond studio sessions", " - World Tour Live"
  s = s.replace(/\s*(?::|\s-)\s+([^:]*)$/, (m, tail: string) => (isQualifier(tail) ? "" : m));
  // Bare trailing editions: "DAMN. COLLECTORS EDITION.", "Purpose Deluxe"
  s = s.replace(
    /\s+(?:(?:super|collector['’]?s|special|expanded|anniversary|tour|platinum|limited|deluxe|bonus track)\s+)*(?:edition|deluxe|remastered)\.?$/i,
    "",
  );
  return s.trim() || albumTitle(a as Album);
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function isSecondary(a: Album): boolean {
  const title = albumTitle(a);
  return SECONDARY_NAME.test(title) || qualifierSegments(title).some((q) => SECONDARY_QUALIFIER.test(q));
}

export interface AlbumGroup<T extends Album = Album> {
  key: string;
  /** The display title for the group (the base title). */
  title: string;
  /** The standard edition, shown in the main discography. */
  main: T;
  /** Every edition, main first, then newest first. */
  versions: T[];
  kind: AlbumKind;
  /** Every edition is a live recording, karaoke, playlist or similar. */
  secondary: boolean;
}

const EXPLICIT_RANK: Record<string, number> = { explicit: 0, notExplicit: 1, cleaned: 2 };

/** Which edition stands for the group: the plain title, a studio release, explicit, fewest tracks, earliest. */
function compareMain(a: Album, b: Album): number {
  const exact = (x: Album) => (normalize(albumTitle(x)) === normalize(baseTitle(x)) ? 0 : 1);
  return (
    exact(a) - exact(b) ||
    Number(isSecondary(a)) - Number(isSecondary(b)) ||
    (EXPLICIT_RANK[a.collectionExplicitness ?? ""] ?? 1) - (EXPLICIT_RANK[b.collectionExplicitness ?? ""] ?? 1) ||
    (a.trackCount ?? 0) - (b.trackCount ?? 0) ||
    (a.releaseDate ?? "").localeCompare(b.releaseDate ?? "") ||
    a.collectionId - b.collectionId
  );
}

/**
 * Group an artist's releases into one entry per album (and per single/EP),
 * newest first by each group's main edition.
 */
export function groupVersions<T extends Album>(albums: T[]): AlbumGroup<T>[] {
  const groups = new Map<string, T[]>();
  for (const a of albums) {
    // Albums and singles/EPs never merge: "Lover" the album is not "Lover (Remix) - Single".
    const shelf = albumKind(a) === "album" ? "album" : "short";
    const key = `${a.artistId ?? a.artistName}|${shelf}|${normalize(baseTitle(a))}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(a);
  }
  const out: AlbumGroup<T>[] = [];
  for (const [key, members] of groups) {
    const main = [...members].sort(compareMain)[0];
    const rest = members
      .filter((m) => m !== main)
      .sort((x, y) => (y.releaseDate ?? "").localeCompare(x.releaseDate ?? "") || x.collectionName.localeCompare(y.collectionName));
    out.push({
      key,
      title: baseTitle(main),
      main,
      versions: [main, ...rest],
      kind: albumKind(main),
      secondary: members.every(isSecondary),
    });
  }
  return out.sort(
    (a, b) => (b.main.releaseDate ?? "").localeCompare(a.main.releaseDate ?? "") || a.title.localeCompare(b.title),
  );
}

/** Does every word of the query appear in the release's title? */
export function matchesQuery(a: Album, query: string): boolean {
  const hay = normalize(a.collectionName);
  return normalize(query)
    .split(" ")
    .filter(Boolean)
    .every((w) => hay.includes(w));
}
