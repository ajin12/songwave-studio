/**
 * Canvas renderer for one or more rows of songs.
 *
 * Each lyric line is a dot on a baseline; semi-transparent arcs join each
 * line to the next time it is sung. The canvas is only as wide as the
 * viewport and is redrawn on scroll, so very long rows (whole albums at
 * high zoom) stay sharp and fast.
 */
import { scaleFor, type ColorScale } from "../lib/color";
import { normalizeLine } from "../lib/lyrics";
import type { RowData, SongData } from "./model";

const MARGIN_X = 48;
const SONG_GAP = 22;
const HEADER_H = 112;
const LABEL_H = 30;
const READOUT_H = 96;
const PLACEHOLDER_LINES = 14;
const SERIF = `"Instrument Serif", "Iowan Old Style", Georgia, serif`;
const SANS = `"Inter Variable", Inter, ui-sans-serif, system-ui, sans-serif`;

export interface HoverInfo {
  row: RowData;
  song: SongData;
  line: number;
}

interface SongLayout {
  song: SongData;
  x: number;
  width: number;
}

interface RowLayout {
  row: RowData;
  top: number;
  baseline: number;
  arcCap: number;
  bottom: number;
  songs: SongLayout[];
  width: number;
}

export interface WaveviewOptions {
  onHover?: (h: HoverInfo | null) => void;
  onSongClick?: (song: SongData, row: RowData) => void;
  /** Songs in multi-song rows get clickable titles. */
  clickableTitles?: boolean;
}

export class Waveview {
  readonly el: HTMLDivElement;
  private canvas = document.createElement("canvas");
  private ctx = this.canvas.getContext("2d")!;
  private scroller = document.createElement("div");
  private spacer = document.createElement("div");
  private readout = document.createElement("div");
  private rows: RowData[] = [];
  private layout: RowLayout[] = [];
  private spacingMode: number | "fit" = "fit";
  private spacing = 6;
  private hover: HoverInfo | null = null;
  private hoverLabel: SongLayout | null = null;
  private query = "";
  private scale: ColorScale = scaleFor("dusk");
  private playhead: { songId: string; line: number } | null = null;
  private images = new Map<string, HTMLImageElement>();
  private frame = 0;
  private resizeObs: ResizeObserver;

  constructor(
    host: HTMLElement,
    private opts: WaveviewOptions = {},
  ) {
    this.el = document.createElement("div");
    this.el.className = "waveview";
    this.scroller.className = "waveview__scroller";
    this.readout.className = "waveview__readout";
    this.readout.setAttribute("aria-live", "polite");
    this.scroller.appendChild(this.spacer);
    this.el.append(this.canvas, this.scroller, this.readout);
    host.appendChild(this.el);

    this.scroller.addEventListener("scroll", () => this.requestDraw(), { passive: true });
    this.scroller.addEventListener("pointermove", (e) => this.onPointer(e));
    this.scroller.addEventListener("pointerdown", (e) => this.onPointer(e));
    this.scroller.addEventListener("pointerleave", () => this.setHover(null));
    this.scroller.addEventListener("click", () => {
      if (this.hoverLabel && this.opts.onSongClick) {
        const row = this.layout.find((r) => r.songs.includes(this.hoverLabel!))!.row;
        this.opts.onSongClick(this.hoverLabel.song, row);
      }
    });
    this.resizeObs = new ResizeObserver(() => this.relayout());
    this.resizeObs.observe(this.el);
    void document.fonts?.ready.then(() => this.requestDraw());
  }

  setScale(scale: ColorScale): void {
    this.scale = scale;
    this.requestDraw();
  }

  /** The line currently being sung (synced playback), or null. */
  setPlayhead(songId: string | null, line: number | null): void {
    const next = songId !== null && line !== null ? { songId, line } : null;
    if (next?.songId === this.playhead?.songId && next?.line === this.playhead?.line) return;
    const prev = this.playhead;
    this.playhead = next;
    if (next && (!prev || prev.songId !== next.songId || prev.line !== next.line)) this.scrollToLine(next.songId, next.line);
    this.requestDraw();
  }

  private scrollToLine(songId: string, line: number): void {
    for (const r of this.layout) {
      const s = r.songs.find((x) => x.song.id === songId);
      if (!s) continue;
      const x = s.x + line * this.spacing;
      const view = this.scroller.clientWidth;
      if (x < this.scroller.scrollLeft + 60 || x > this.scroller.scrollLeft + view - 60) {
        this.scroller.scrollTo({ left: x - view / 3, behavior: "smooth" });
      }
    }
  }

  destroy(): void {
    this.resizeObs.disconnect();
    cancelAnimationFrame(this.frame);
    this.el.remove();
  }

  setRows(rows: RowData[]): void {
    this.rows = rows;
    for (const r of rows) if (r.cover) this.loadImage(r.cover);
    if (this.hover) {
      // Keep the hover pointing at fresh song objects (or drop it).
      const song = rows.flatMap((r) => r.songs).find((s) => s.id === this.hover!.song.id);
      this.hover = song && song.status === "ready" && this.hover.line < song.lines.length
        ? { ...this.hover, song, row: rows.find((r) => r.songs.includes(song))! }
        : null;
    }
    this.relayout();
  }

  /** Pixels between lyric dots, or "fit" to squeeze the widest row into view. */
  setSpacing(mode: number | "fit"): void {
    this.spacingMode = mode;
    this.relayout();
  }

  get currentSpacing(): number {
    return this.spacing;
  }

  setQuery(q: string): void {
    this.query = normalizeLine(q);
    this.requestDraw();
  }

  /** Hover from outside (e.g. the lyric sheet). */
  focusLine(songId: string, line: number | null): void {
    if (line === null) return this.setHover(null);
    for (const r of this.layout) {
      const s = r.songs.find((x) => x.song.id === songId);
      if (s) {
        this.setHover({ row: r.row, song: s.song, line }, false);
        this.scrollToLine(songId, line);
      }
    }
  }

  // ---------------------------------------------------------------- layout

  private relayout(): void {
    const viewW = Math.max(320, this.el.clientWidth);
    const lineCount = (s: SongData) => (s.status === "ready" ? s.lines.length : PLACEHOLDER_LINES);

    if (this.spacingMode === "fit") {
      // The largest spacing at which every row fits the viewport.
      const perRow = this.rows.map((r) => {
        const lines = r.songs.reduce((n, s) => n + Math.max(1, lineCount(s) - 1), 0);
        const gaps = Math.max(0, r.songs.length - 1) * (SONG_GAP + 4);
        return (viewW - MARGIN_X * 2 - gaps) / Math.max(1, lines);
      });
      // One song can spread out; whole albums stay dense enough to read as a shape
      // (below 3px they scroll instead of turning into a smear).
      const single = this.rows.every((r) => r.songs.length === 1);
      this.spacing = single ? clamp(Math.min(...perRow), 2, 48) : clamp(Math.min(...perRow), 3, 26);
    } else {
      this.spacing = this.spacingMode;
    }

    const sp = this.spacing;
    const arcCap = clamp(window.innerHeight * 0.42, 140, 360);
    let top = 0;
    let maxW = viewW;
    this.layout = this.rows.map((row) => {
      let x = MARGIN_X;
      let maxR = 0;
      const songs = row.songs.map((song) => {
        const n = lineCount(song);
        const width = Math.max(0, n - 1) * sp;
        for (const a of song.rep.arcs) maxR = Math.max(maxR, ((a.to - a.from) * sp) / 2);
        const l = { song, x, width };
        x += width + SONG_GAP + 4;
        return l;
      });
      const arcH = Math.min(maxR, arcCap) + 18;
      const baseline = top + HEADER_H + Math.max(arcH, 60);
      const bottom = baseline + LABEL_H + READOUT_H;
      const rl: RowLayout = { row, top, baseline, arcCap, bottom, songs, width: x + MARGIN_X };
      top = bottom + 24;
      maxW = Math.max(maxW, rl.width);
      return rl;
    });

    const h = Math.max(top, 200);
    this.spacer.style.width = `${maxW}px`;
    this.spacer.style.height = `${h}px`;
    this.el.style.height = `${h}px`;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(viewW * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = `${viewW}px`;
    this.canvas.style.height = `${h}px`;
    this.draw();
  }

  // ----------------------------------------------------------- interaction

  private onPointer(e: PointerEvent): void {
    const rect = this.scroller.getBoundingClientRect();
    const x = e.clientX - rect.left + this.scroller.scrollLeft;
    const y = e.clientY - rect.top;
    let label: SongLayout | null = null;
    let hit: HoverInfo | null = null;

    for (const r of this.layout) {
      if (y < r.top + HEADER_H - 10 || y > r.baseline + LABEL_H) continue;
      // Song title band below the baseline.
      if (y > r.baseline + 10) {
        if (this.opts.clickableTitles && r.songs.length > 1) {
          label = r.songs.find((s) => x >= s.x - 4 && x <= s.x + Math.max(s.width, 60)) ?? null;
        }
        break;
      }
      // Anywhere above a song (dots or arcs): snap to the nearest line.
      for (const s of r.songs) {
        if (s.song.status !== "ready") continue;
        if (x < s.x - 8 || x > s.x + s.width + 8) continue;
        const line = clamp(Math.round((x - s.x) / this.spacing), 0, s.song.lines.length - 1);
        hit = { row: r.row, song: s.song, line };
        break;
      }
      break;
    }

    if (label !== this.hoverLabel) {
      this.hoverLabel = label;
      this.scroller.style.cursor = label ? "pointer" : "";
      this.requestDraw();
    }
    this.setHover(hit);
  }

  private setHover(h: HoverInfo | null, notify = true): void {
    const same = h && this.hover && h.song === this.hover.song && h.line === this.hover.line;
    if (same || (!h && !this.hover)) return;
    this.hover = h;
    if (notify) this.opts.onHover?.(h);
    this.requestDraw();
  }

  // -------------------------------------------------------------- drawing

  private requestDraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  private loadImage(src: string): void {
    if (this.images.has(src)) return;
    const img = new Image();
    img.onload = () => this.requestDraw();
    img.src = src;
    this.images.set(src, img);
  }

  /** Which lines should glow: the hovered line's repeats, or lyric-search matches. */
  private focus(): HoverInfo | null {
    if (this.hover) return this.hover;
    const p = this.playhead;
    if (!p) return null;
    for (const r of this.layout) {
      const s = r.songs.find((x) => x.song.id === p.songId);
      if (s && s.song.status === "ready" && p.line < s.song.lines.length) return { row: r.row, song: s.song, line: p.line };
    }
    return null;
  }

  private matcher(): ((song: SongData, i: number) => boolean) | null {
    const h = this.focus();
    if (h) {
      const g = h.song.rep.group[h.line];
      const key = h.song.rep.keys[h.line];
      return (song, i) => (song === h.song ? song.rep.group[i] === g : key.length > 0 && song.rep.keys[i] === key);
    }
    if (this.query) {
      const q = this.query;
      const hitGroups = new Map<SongData, Set<number>>();
      for (const r of this.rows)
        for (const s of r.songs) {
          const set = new Set<number>();
          s.rep.keys.forEach((k, i) => k.includes(q) && set.add(s.rep.group[i]));
          hitGroups.set(s, set);
        }
      return (song, i) => hitGroups.get(song)?.has(song.rep.group[i]) ?? false;
    }
    return null;
  }

  private draw(): void {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const viewW = this.canvas.width / dpr;
    const ox = this.scroller.scrollLeft;
    const sp = this.spacing;
    const scale = this.scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewW, this.canvas.height / dpr);

    const match = this.matcher();
    const focus = this.focus();
    const dim = match !== null;
    const play = !this.hover && this.playhead ? this.playhead : null;
    const dot = clamp(sp * 0.42, 1.6, 4.4);
    const lw = clamp(sp * 0.45, 0.8, 2.6);

    for (const r of this.layout) {
      this.drawHeader(r);
      ctx.save();
      ctx.translate(-ox, 0);
      for (const s of r.songs) {
        if (s.x + s.width < ox - 20 || s.x > ox + viewW + 20) continue;
        const song = s.song;
        if (song.status !== "ready") {
          this.drawPlaceholder(s, r.baseline);
          continue;
        }
        const playing = play?.songId === song.id ? play.line : -1;
        // Arcs fade a little as more of them stack up, so dense choruses stay legible.
        const baseAlpha = clamp(0.5 / Math.sqrt(1 + song.rep.arcs.length / 40), 0.12, 0.32);

        // Quiet arcs first, then highlighted ones on top with a soft glow.
        const hot: typeof song.rep.arcs = [];
        ctx.lineWidth = lw;
        for (const a of song.rep.arcs) {
          if (match && match(song, a.from)) {
            hot.push(a);
            continue;
          }
          const future = playing >= 0 && a.to > playing;
          this.strokeArc(s.x, r, a.from, a.to, scale.css(song.sentiment[a.from], dim ? 0.06 : future ? baseAlpha * 0.45 : baseAlpha));
        }
        if (hot.length) {
          ctx.save();
          ctx.lineWidth = lw * 1.4;
          ctx.shadowBlur = 10;
          for (const a of hot) {
            const c = scale.css(song.sentiment[a.from], playing >= 0 && a.to > playing ? 0.45 : 0.95);
            ctx.shadowColor = c;
            this.strokeArc(s.x, r, a.from, a.to, c);
          }
          ctx.restore();
        }

        for (let i = 0; i < song.lines.length; i++) {
          const isHot = match ? match(song, i) : false;
          const future = playing >= 0 && i > playing;
          const x = s.x + i * sp;
          const alpha = dim && !isHot ? 0.25 : future ? 0.4 : 1;
          ctx.fillStyle = scale.css(song.sentiment[i], alpha);
          ctx.beginPath();
          ctx.arc(x, r.baseline, isHot ? dot * 1.2 : dot, 0, Math.PI * 2);
          ctx.fill();
        }

        if (focus && focus.song === song) {
          const x = s.x + focus.line * sp;
          ctx.save();
          const c = scale.css(song.sentiment[focus.line]);
          ctx.shadowColor = c;
          ctx.shadowBlur = 16;
          ctx.fillStyle = c;
          ctx.beginPath();
          ctx.arc(x, r.baseline, dot * 1.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          ctx.strokeStyle = "rgba(255,255,255,0.85)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, r.baseline, dot * 1.6 + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Song titles.
      ctx.font = `450 11.5px ${SANS}`;
      ctx.textBaseline = "top";
      for (const s of r.songs) {
        if (r.songs.length === 1) break; // the row header already names a lone song
        if (s.x + s.width < ox - 300 || s.x > ox + viewW + 20) continue;
        const hovered = this.hoverLabel === s;
        const active = focus?.song === s.song;
        ctx.fillStyle = hovered || active ? "#fff" : s.song.status === "ready" ? "rgba(255,255,255,0.62)" : "rgba(255,255,255,0.32)";
        const maxW = Math.max(s.width + SONG_GAP - 6, 46);
        const label = fitText(ctx, s.song.title, maxW);
        ctx.fillText(label, s.x - dot, r.baseline + 16);
        if (hovered) {
          const w = ctx.measureText(label).width;
          ctx.fillRect(s.x - dot, r.baseline + 31, w, 1);
        }
      }
      ctx.restore();
    }
    this.updateReadout(ox, viewW);
  }

  private strokeArc(songX: number, r: RowLayout, from: number, to: number, color: string): void {
    const ctx = this.ctx;
    const rx = ((to - from) * this.spacing) / 2;
    const ry = Math.min(rx, r.arcCap);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.ellipse(songX + from * this.spacing + rx, r.baseline, rx, ry, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
  }

  private drawHeader(r: RowLayout): void {
    const ctx = this.ctx;
    const size = 72;
    const y = r.top + 14;
    const img = r.row.cover ? this.images.get(r.row.cover) : undefined;
    let tx = MARGIN_X;
    if (img?.complete && img.naturalWidth) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.6)";
      ctx.shadowBlur = 18;
      ctx.beginPath();
      ctx.roundRect(MARGIN_X, y, size, size, 6);
      ctx.clip();
      ctx.drawImage(img, MARGIN_X, y, size, size);
      ctx.restore();
      tx += size + 20;
    }
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#fff";
    ctx.font = `400 34px ${SERIF}`;
    ctx.fillText(r.row.title, tx, y + 38);
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.font = `450 13px ${SANS}`;
    ctx.fillText(r.row.subtitle, tx, y + 62);
  }

  private drawPlaceholder(s: SongLayout, baseline: number): void {
    const ctx = this.ctx;
    const status = s.song.status;
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    const pulse = status === "loading" ? 0.5 + 0.5 * Math.sin(performance.now() / 300 + s.x / 80) : 1;
    for (let i = 0; i < PLACEHOLDER_LINES; i++) {
      ctx.globalAlpha = status === "loading" ? 0.4 + 0.6 * pulse : 0.7;
      ctx.fillRect(s.x + i * this.spacing - 0.75, baseline - 0.75, 1.5, 1.5);
    }
    ctx.globalAlpha = 1;
    ctx.font = `450 11px ${SANS}`;
    ctx.textBaseline = "bottom";
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    const note = status === "loading" ? "" : status === "instrumental" ? "instrumental" : "no lyrics found";
    if (note) ctx.fillText(note, s.x, baseline - 8);
    if (status === "loading") this.requestDraw();
  }

  private updateReadout(ox: number, viewW: number): void {
    const h = this.focus();
    if (!h) {
      this.readout.classList.remove("is-visible");
      return;
    }
    const r = this.layout.find((l) => l.row === h.row);
    const s = r?.songs.find((x) => x.song === h.song);
    if (!r || !s) return;
    const sent = h.song.sentiment[h.line];
    const times = h.song.rep.groupSize[h.song.rep.group[h.line]];
    const nth = h.song.rep.occurrence[h.line] + 1;
    const el = this.readout;
    el.style.top = `${r.baseline + LABEL_H + 6}px`;
    const left = clamp(s.x - ox, 16, Math.max(16, viewW - Math.min(560, viewW - 32) - 16));
    el.style.left = `${left}px`;
    el.style.maxWidth = `${Math.min(560, viewW - 32)}px`;
    el.innerHTML = "";
    const lyric = document.createElement("div");
    lyric.className = "waveview__lyric";
    lyric.style.color = this.scale.css(sent);
    lyric.textContent = h.song.lines[h.line];
    const meta = document.createElement("div");
    meta.className = "waveview__meta";
    const t = h.song.times?.[h.line];
    const parts = [
      h.row.songs.length > 1 ? h.song.title : "",
      t !== undefined ? formatTime(t) : "",
      `line ${h.line + 1} of ${h.song.lines.length}`,
      times > 1 ? `sung ${times}× (this is #${nth})` : "sung once",
      `sentiment ${sent >= 0 ? "+" : "−"}${Math.abs(sent).toFixed(2)}`,
    ].filter(Boolean);
    meta.textContent = parts.join("  ·  ");
    el.append(lyric, meta);
    el.classList.add("is-visible");
  }
}

export function formatTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid) + "…").width <= maxW) lo = mid;
    else hi = mid - 1;
  }
  return lo > 0 ? text.slice(0, lo).trimEnd() + "…" : "";
}
