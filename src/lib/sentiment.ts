/**
 * Per-line sentiment in -1..1, computed in the browser. Two engines:
 *
 * - "vader" (default): VADER, a rule-based model built for short informal
 *   text. Unlike a plain word list it understands negation ("not happy"),
 *   intensifiers ("so sad"), contrast ("but"), caps and exclamation marks.
 *   Instant, ~300 KB, no network.
 * - "neural": a RoBERTa model fine-tuned on ~124M tweets
 *   (cardiffnlp/twitter-roberta-base-sentiment-latest), run on-device with
 *   Transformers.js. Noticeably better on figurative lines, but the first use
 *   downloads ~125 MB (cached by the browser afterwards) and scoring a song
 *   takes a second or two. Score = P(positive) - P(negative).
 */
import vader from "vader-sentiment";

export type SentimentEngine = "vader" | "neural";

export function vaderScore(line: string): number {
  return vader.SentimentIntensityAnalyzer.polarity_scores(line).compound;
}

export function vaderSong(lines: string[]): number[] {
  const memo = new Map<string, number>();
  return lines.map((l) => {
    let v = memo.get(l);
    if (v === undefined) memo.set(l, (v = vaderScore(l)));
    return v;
  });
}

// ------------------------------------------------------------------ neural

const MODELS = ["Xenova/twitter-roberta-base-sentiment-latest", "Xenova/distilbert-base-uncased-finetuned-sst-2-english"];

type Classifier = (texts: string[], opts: { top_k: number | null }) => Promise<{ label: string; score: number }[][]>;
let classifier: Promise<Classifier> | null = null;
const neuralMemo = new Map<string, number>();

export interface LoadProgress {
  loaded: number; // bytes so far across files
  total: number;
}

function loadClassifier(onProgress?: (p: LoadProgress) => void): Promise<Classifier> {
  if (classifier) return classifier;
  classifier = (async () => {
    // Loaded on demand so the main bundle stays small.
    const { pipeline } = await import("@huggingface/transformers");
    const files = new Map<string, { loaded: number; total: number }>();
    const progress_callback = (e: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (e.status !== "progress" || !e.file) return;
      files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 });
      let loaded = 0;
      let total = 0;
      for (const f of files.values()) {
        loaded += f.loaded;
        total += f.total;
      }
      onProgress?.({ loaded, total });
    };
    let lastErr: unknown;
    for (const model of MODELS) {
      try {
        const pipe = await pipeline("text-classification", model, { dtype: "q8", progress_callback });
        return pipe as unknown as Classifier;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr;
  })();
  classifier.catch(() => (classifier = null));
  return classifier;
}

export async function neuralSong(lines: string[], onProgress?: (p: LoadProgress) => void): Promise<number[]> {
  const todo = [...new Set(lines.filter((l) => !neuralMemo.has(l)))];
  if (todo.length) {
    const clf = await loadClassifier(onProgress);
    for (let i = 0; i < todo.length; i += 16) {
      const batch = todo.slice(i, i + 16);
      const out = await clf(batch, { top_k: null });
      batch.forEach((line, j) => {
        const labels = out[j];
        const p = (re: RegExp) => labels.find((l) => re.test(l.label))?.score ?? 0;
        neuralMemo.set(line, p(/^pos/i) - p(/^neg/i));
      });
    }
  }
  return lines.map((l) => neuralMemo.get(l) ?? 0);
}
