/**
 * Per-line sentiment, computed in the browser with the AFINN-165 lexicon
 * (via the MIT-licensed `sentiment` package). No API key, no network call,
 * and lyrics never leave the page.
 *
 * AFINN gives each word a score from -5 to +5 and sums them per line. We
 * squash that sum into -1..1 with the same normalization VADER uses
 * (x / sqrt(x^2 + alpha)), so one mildly positive word lands near +0.5 and
 * a line full of strong words approaches +/-1.
 */
import Sentiment from "sentiment";

const analyzer = new Sentiment();
const ALPHA = 15;

export function lineSentiment(line: string): number {
  const { score } = analyzer.analyze(line);
  if (score === 0) return 0;
  return score / Math.sqrt(score * score + ALPHA);
}

export function songSentiment(lines: string[]): number[] {
  return lines.map(lineSentiment);
}
