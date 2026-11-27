/**
 * Numeric color scale with linear interpolation between stops.
 * Adapted from Martin's p5.js sketch: https://openprocessing.org/sketch/1681570
 * Palette checked with Adobe's accessible color tool:
 * https://color.adobe.com/create/color-accessibility
 */
export type RGB = [number, number, number];

export class ColorScale {
  constructor(
    private readonly colors: RGB[],
    private readonly stops: number[],
  ) {
    if (colors.length !== stops.length) throw new Error("colors and stops must be the same length");
  }

  get min(): number {
    return this.stops[0];
  }

  get max(): number {
    return this.stops[this.stops.length - 1];
  }

  rgb(x: number): RGB {
    const n = this.stops.length;
    if (Number.isNaN(x)) x = (this.min + this.max) / 2;
    if (x <= this.min) return this.colors[0];
    if (x >= this.max) return this.colors[n - 1];
    for (let i = 1; i < n; i++) {
      if (x <= this.stops[i]) {
        const t = (x - this.stops[i - 1]) / (this.stops[i] - this.stops[i - 1]);
        const a = this.colors[i - 1];
        const b = this.colors[i];
        return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
      }
    }
    return this.colors[n - 1];
  }

  css(x: number, alpha = 1): string {
    const [r, g, b] = this.rgb(x);
    return `rgba(${r | 0}, ${g | 0}, ${b | 0}, ${alpha})`;
  }

  /** A CSS linear-gradient for legends. */
  gradient(direction = "to right"): string {
    const steps = 12;
    const cols = Array.from({ length: steps + 1 }, (_, i) => this.css(this.min + ((this.max - this.min) * i) / steps));
    return `linear-gradient(${direction}, ${cols.join(", ")})`;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function hex(h: string): RGB {
  const v = h.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/** Red (negative) -> soft grey (neutral) -> blue (positive), from the original sketch. */
export const SENTIMENT_SCALE = new ColorScale([hex("#FF5258"), hex("#EBEBEB"), hex("#009DFF")], [-1, 0, 1]);
