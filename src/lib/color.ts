/**
 * Diverging color scales for sentiment.
 *
 * The original sketch lerped red -> light grey -> blue in RGB (scale code
 * adapted from Martin's sketch, https://openprocessing.org/sketch/1681570).
 * Two changes make it read better:
 *  - Interpolation happens in OKLab, a perceptual color space, so the
 *    midpoints don't go muddy and equal steps in score look like equal steps
 *    in color.
 *  - In the new palettes, neutral is a dim slate instead of near-white, so
 *    emotionally charged lines glow and neutral ones recede. In the original,
 *    the most neutral lines were the brightest thing on the page.
 */
export type RGB = [number, number, number];

export interface Palette {
  id: string;
  name: string;
  stops: [string, string, string]; // negative, neutral, positive
  space: "oklab" | "rgb";
}

export const PALETTES: Palette[] = [
  { id: "dusk", name: "Dusk", stops: ["#ff5f7e", "#5d6270", "#3fd0e6"], space: "oklab" },
  { id: "ember", name: "Ember & ice", stops: ["#ff8a3d", "#5a5c66", "#8c9bff"], space: "oklab" },
  { id: "bloom", name: "Bloom", stops: ["#e0567a", "#6a6570", "#7fdc9b"], space: "oklab" },
  { id: "original", name: "Original", stops: ["#FF5258", "#EBEBEB", "#009DFF"], space: "rgb" },
];

export class ColorScale {
  private readonly lab: [number, number, number][];
  private readonly rgbStops: RGB[];
  private readonly cache = new Map<number, RGB>();

  constructor(readonly palette: Palette) {
    this.rgbStops = palette.stops.map(hex);
    this.lab = this.rgbStops.map(rgbToOklab);
  }

  readonly min = -1;
  readonly max = 1;

  rgb(x: number): RGB {
    if (Number.isNaN(x)) x = 0;
    x = Math.max(-1, Math.min(1, x));
    const key = Math.round(x * 500);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const [i, t] = x < 0 ? [0, x + 1] : [1, x];
    let out: RGB;
    if (this.palette.space === "rgb") {
      const a = this.rgbStops[i];
      const b = this.rgbStops[i + 1];
      out = [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    } else {
      const a = this.lab[i];
      const b = this.lab[i + 1];
      out = oklabToRgb([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]);
    }
    this.cache.set(key, out);
    return out;
  }

  css(x: number, alpha = 1): string {
    const [r, g, b] = this.rgb(x);
    return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${alpha})`;
  }

  /** A CSS linear-gradient for legends. */
  gradient(direction = "to right"): string {
    const steps = 16;
    const cols = Array.from({ length: steps + 1 }, (_, i) => this.css(-1 + (2 * i) / steps));
    return `linear-gradient(${direction}, ${cols.join(", ")})`;
  }
}

export function scaleFor(id: string): ColorScale {
  return new ColorScale(PALETTES.find((p) => p.id === id) ?? PALETTES[0]);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hex(h: string): RGB {
  const v = h.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

// OKLab conversion (Björn Ottosson, https://bottosson.github.io/posts/oklab/)
const toLinear = (c: number) => {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) => {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(v * 255)));
};

export function rgbToOklab([r8, g8, b8]: RGB): [number, number, number] {
  const r = toLinear(r8);
  const g = toLinear(g8);
  const b = toLinear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, A, B]: [number, number, number]): RGB {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}
