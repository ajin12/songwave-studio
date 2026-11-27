/**
 * Play-along: drive a clock (YouTube video, a local audio file, or silent
 * timing) and report which lyric line is being sung.
 *
 * Line times come from LRCLIB's timestamped lyrics. When a song has none,
 * lines are spread evenly over the track length, which is only a rough guide.
 */
import { h, clear } from "../ui/dom";
import { cacheGet, cacheSet } from "../api/cache";
import { formatTime } from "../viz/waveview";
import type { SongData } from "../viz/model";

interface Clock {
  play(): void;
  pause(): void;
  seek(t: number): void;
  time(): number;
  duration(): number;
  playing(): boolean;
  destroy(): void;
}

// ------------------------------------------------------------------ clocks

class SilentClock implements Clock {
  private start = 0;
  private offset = 0;
  private running = false;
  constructor(private len: number) {}
  play() {
    if (this.running) return;
    if (this.offset >= this.len) this.offset = 0;
    this.start = performance.now();
    this.running = true;
  }
  pause() {
    this.offset = this.time();
    this.running = false;
  }
  seek(t: number) {
    this.offset = t;
    this.start = performance.now();
  }
  time() {
    const t = this.running ? this.offset + (performance.now() - this.start) / 1000 : this.offset;
    if (t >= this.len && this.running) {
      this.running = false;
      this.offset = this.len;
    }
    return Math.min(t, this.len);
  }
  duration() {
    return this.len;
  }
  playing() {
    return this.running;
  }
  destroy() {}
}

class AudioClock implements Clock {
  readonly audio = new Audio();
  constructor(src: string) {
    this.audio.src = src;
    this.audio.preload = "auto";
  }
  play() {
    void this.audio.play();
  }
  pause() {
    this.audio.pause();
  }
  seek(t: number) {
    this.audio.currentTime = t;
  }
  time() {
    return this.audio.currentTime;
  }
  duration() {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }
  playing() {
    return !this.audio.paused && !this.audio.ended;
  }
  destroy() {
    this.audio.pause();
    URL.revokeObjectURL(this.audio.src);
  }
}

// Minimal typings for the YouTube IFrame Player API.
interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(t: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  destroy(): void;
}
declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: object) => YTPlayer; PlayerState: { PLAYING: number } };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApi: Promise<void> | null = null;
function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  ytApi ??= new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => {
      ytApi = null;
      reject(new Error("Couldn't load the YouTube player."));
    };
    document.head.append(s);
  });
  return ytApi;
}

export function youtubeId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.endsWith("youtu.be")) return u.pathname.slice(1, 12) || null;
    if (u.hostname.includes("youtube")) {
      const v = u.searchParams.get("v");
      if (v) return v.slice(0, 11);
      const m = u.pathname.match(/\/(embed|shorts|live)\/([\w-]{11})/);
      if (m) return m[2];
    }
  } catch {
    /* not a URL */
  }
  return null;
}

class YouTubeClock implements Clock {
  private player: YTPlayer | null = null;
  readonly ready: Promise<void>;
  constructor(videoId: string, host: HTMLElement) {
    const el = h("div");
    host.append(el);
    this.ready = loadYouTubeApi().then(
      () =>
        new Promise<void>((resolve, reject) => {
          this.player = new window.YT!.Player(el, {
            videoId,
            width: 256,
            height: 144,
            playerVars: { playsinline: 1, rel: 0, modestbranding: 1 },
            events: { onReady: () => resolve(), onError: () => reject(new Error("YouTube couldn't play that video.")) },
          });
        }),
    );
  }
  play() {
    this.player?.playVideo();
  }
  pause() {
    this.player?.pauseVideo();
  }
  seek(t: number) {
    this.player?.seekTo(t, true);
  }
  time() {
    return this.player?.getCurrentTime() ?? 0;
  }
  duration() {
    return this.player?.getDuration() ?? 0;
  }
  playing() {
    return this.player?.getPlayerState() === 1;
  }
  destroy() {
    this.player?.destroy();
  }
}

// ------------------------------------------------------------------ timing

/** Start time of each line: timestamps when available, else an even spread. */
export function lineTimes(song: SongData, fallbackDuration: number): { times: number[]; synced: boolean } {
  if (song.times?.length === song.lines.length) return { times: song.times, synced: true };
  const n = song.lines.length;
  const d = song.durationSec || fallbackDuration || n * 3.5;
  const start = d * 0.06;
  const span = d * 0.9;
  return { times: Array.from({ length: n }, (_, i) => start + (span * i) / Math.max(1, n)), synced: false };
}

/** Index of the line being sung at time t (-1 before the first line). */
export function lineAt(times: number[], t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

// --------------------------------------------------------------------- UI

type Source = "timing" | "youtube" | "file";

export class PlayerPanel {
  readonly el: HTMLElement;
  private clock: Clock | null = null;
  private source: Source = "timing";
  private offset = 0;
  private frame = 0;
  private times: number[];
  private synced: boolean;
  private lastLine = -2;

  private playBtn = h("button.player__play", { type: "button", "aria-label": "Play" });
  private bar = h("input.player__bar", { type: "range", min: 0, max: 1000, value: 0, "aria-label": "Position" }) as HTMLInputElement;
  private timeEl = h("span.player__time", {}, "0:00");
  private sourceHost = h("div.player__source");
  private videoHost = h("div.player__video");
  private status = h("p.player__status");
  private offsetEl = h("span.player__offset", {}, "+0.0s");

  constructor(
    private song: SongData,
    private onLine: (line: number | null) => void,
  ) {
    const t = lineTimes(song, 0);
    this.times = t.times;
    this.synced = t.synced;
    this.offset = cacheGet<number>(`offset:${song.id}`) ?? 0;

    this.playBtn.append(icon("play"));
    this.playBtn.addEventListener("click", () => this.toggle());
    this.bar.addEventListener("input", () => {
      const c = this.ensureClock();
      if (!c) return;
      c.seek((Number(this.bar.value) / 1000) * this.duration());
      this.tick(true);
    });

    const tabs = (["timing", "youtube", "file"] as const).map((s) =>
      h(
        "button.chip",
        { type: "button", "aria-pressed": String(s === this.source), onclick: () => this.setSource(s) },
        { timing: "Lyrics only", youtube: "YouTube", file: "Audio file" }[s],
      ),
    );
    this.tabs = tabs;

    const nudge = (d: number) => () => {
      this.offset = Math.round((this.offset + d) * 10) / 10;
      cacheSet(`offset:${song.id}`, this.offset, 0);
      this.offsetEl.textContent = `${this.offset >= 0 ? "+" : "−"}${Math.abs(this.offset).toFixed(1)}s`;
      this.tick(true);
    };
    this.offsetEl.textContent = `${this.offset >= 0 ? "+" : "−"}${Math.abs(this.offset).toFixed(1)}s`;

    this.el = h(
      "section.player",
      { "aria-label": "Play along" },
      h(
        "div.player__main",
        {},
        this.playBtn,
        h("div.player__track", {}, this.bar, this.timeEl),
        h(
          "div.player__sync",
          { title: "Shift the lyrics earlier or later if they drift from the audio" },
          h("span.player__label", {}, "Sync"),
          h("button.chip.chip--icon", { type: "button", "aria-label": "Lyrics earlier", onclick: nudge(-0.5) }, "−"),
          this.offsetEl,
          h("button.chip.chip--icon", { type: "button", "aria-label": "Lyrics later", onclick: nudge(0.5) }, "+"),
        ),
      ),
      h("div.player__sources", {}, h("span.player__label", {}, "Play with"), tabs, this.sourceHost),
      this.videoHost,
      this.status,
    );
    this.setSource("timing");
  }

  private tabs: HTMLElement[];

  private duration(): number {
    return this.clock?.duration() || this.song.durationSec || (this.times.at(-1) ?? 0) + 8;
  }

  private setSource(s: Source): void {
    this.stop();
    this.source = s;
    this.tabs.forEach((t, i) => t.setAttribute("aria-pressed", String(["timing", "youtube", "file"][i] === s)));
    clear(this.sourceHost);
    clear(this.videoHost);
    this.videoHost.hidden = true;
    const timingNote = this.synced
      ? "Timed with LRCLIB's timestamped lyrics."
      : "This song has no timestamped lyrics, so line timing is spread evenly and will drift.";

    if (s === "timing") {
      this.setStatus(`Plays the lyric timing without sound. ${timingNote}`);
    } else if (s === "youtube") {
      const input = h("input.player__input", { type: "url", placeholder: "Paste a YouTube link", "aria-label": "YouTube link" }) as HTMLInputElement;
      const saved = cacheGet<string>(`yt:${this.song.id}`);
      if (saved) input.value = `https://youtu.be/${saved}`;
      const q = encodeURIComponent(`${this.song.artist} ${this.song.title} official audio`);
      const load = () => {
        const id = youtubeId(input.value);
        if (!id) return this.setStatus("That doesn't look like a YouTube link.", true);
        cacheSet(`yt:${this.song.id}`, id, 0);
        this.loadYouTube(id);
      };
      input.addEventListener("change", load);
      this.sourceHost.append(
        input,
        h("button.chip", { type: "button", onclick: load }, "Load"),
        h("a.chip.chip--link", { href: `https://www.youtube.com/results?search_query=${q}`, target: "_blank", rel: "noopener" }, "Find on YouTube ↗"),
      );
      this.setStatus(`Tip: an "official audio" upload syncs best, since music videos often have intros. ${timingNote}`);
      if (saved) this.loadYouTube(saved);
    } else {
      const file = h("input", { type: "file", accept: "audio/*", "aria-label": "Audio file" }) as HTMLInputElement;
      const label = h("label.chip.chip--file", {}, "Choose a file…", file);
      file.addEventListener("change", () => {
        const f = file.files?.[0];
        if (!f) return;
        this.clock?.destroy();
        this.clock = new AudioClock(URL.createObjectURL(f));
        label.firstChild!.textContent = f.name;
        this.setStatus(`Ready. The file stays on your computer. ${timingNote}`);
      });
      this.sourceHost.append(label);
      this.setStatus(`Use a song file you own (mp3, m4a, wav…). ${timingNote}`);
    }
  }

  private loadYouTube(id: string): void {
    this.clock?.destroy();
    clear(this.videoHost);
    this.videoHost.hidden = false;
    const yt = new YouTubeClock(id, this.videoHost);
    this.clock = yt;
    this.setStatus("Loading the video…");
    yt.ready.then(
      () => this.setStatus(this.synced ? "Ready. Press play." : "Ready. Timing is estimated for this song."),
      (e: Error) => this.setStatus(e.message, true),
    );
  }

  private setStatus(text: string, error = false): void {
    this.status.textContent = text;
    this.status.classList.toggle("is-error", error);
  }

  private ensureClock(): Clock | null {
    if (!this.clock && this.source === "timing") this.clock = new SilentClock(this.duration());
    if (!this.clock) this.setStatus(this.source === "file" ? "Choose an audio file first." : "Paste a YouTube link first.", true);
    return this.clock;
  }

  private toggle(): void {
    const c = this.ensureClock();
    if (!c) return;
    if (c.playing()) c.pause();
    else c.play();
    cancelAnimationFrame(this.frame);
    const loop = () => {
      this.tick();
      this.frame = requestAnimationFrame(loop);
    };
    loop();
  }

  private tick(force = false): void {
    const c = this.clock;
    if (!c) return;
    const t = c.time();
    const d = this.duration();
    if (document.activeElement !== this.bar) this.bar.value = String(d ? Math.round((t / d) * 1000) : 0);
    this.timeEl.textContent = `${formatTime(t)} / ${formatTime(d)}`;
    const playing = c.playing();
    const ic = playing ? "pause" : "play";
    if (this.playBtn.dataset.icon !== ic) {
      clear(this.playBtn);
      this.playBtn.append(icon(ic));
      this.playBtn.dataset.icon = ic;
      this.playBtn.setAttribute("aria-label", playing ? "Pause" : "Play");
    }
    const line = lineAt(this.times, t - this.offset);
    if (line !== this.lastLine || force) {
      this.lastLine = line;
      this.onLine(line >= 0 && (playing || t > 0) ? line : null);
    }
  }

  private stop(): void {
    cancelAnimationFrame(this.frame);
    this.clock?.destroy();
    this.clock = null;
    this.lastLine = -2;
    this.onLine(null);
    this.bar.value = "0";
    this.timeEl.textContent = "0:00";
  }

  destroy(): void {
    this.stop();
  }
}

function icon(name: "play" | "pause"): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML =
    name === "play"
      ? '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/>'
      : '<rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor"/>';
  return svg;
}
