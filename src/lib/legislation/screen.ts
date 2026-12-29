/**
 * The rules that look at a change before any model does. They only ever raise a
 * change for the Board to read: "substantive" means "may change the effect, look
 * at it", and "technical" is said only when the words are the same. Pure.
 */
import { MARKER_LABELS, markerChanges, normalise, MARKERS } from "./analysis";

const NUMBER_WORDS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion half third quarter percent twice dozen".split(" ");
const TIME_WORDS = "immediately annually annual yearly monthly weekly daily quarterly biannually biennially day days week weeks month months year years hour hours deadline january february march april june july august september october november december".split(" ");
const ACTOR_WORDS = "state states government governments operator operators company companies manufacturer manufacturers provider providers council assembly secretariat secretary general agency agencies organisation organisations organization organizations office register commission panel parties party members civilian military commercial private".split(" ");

export const tokens = (text: string) => normalise(text).match(/\p{L}+(?:['-]\p{L}+)*|\d+(?:[.,]\d+)*|[%$€£<>=+]/gu) ?? [];

/** Words of a list that one side has more of than the other. */
function changed(from: string[], to: string[], wanted: (t: string) => boolean) {
  const tally = new Map<string, number>();
  for (const t of from) if (wanted(t)) tally.set(t, (tally.get(t) ?? 0) - 1);
  for (const t of to) if (wanted(t)) tally.set(t, (tally.get(t) ?? 0) + 1);
  return {
    added: [...tally].filter(([, n]) => n > 0).map(([t]) => t),
    removed: [...tally].filter(([, n]) => n < 0).map(([t]) => t),
  };
}

const isNumber = (t: string) => /\d|[%$€£]/.test(t) || NUMBER_WORDS.includes(t);
const EXTRA = [
  ["Numbers", isNumber],
  ["Timing", (t: string) => TIME_WORDS.includes(t)],
  ["Actors", (t: string) => ACTOR_WORDS.includes(t)],
] as const;

const say = (label: string, { added, removed }: { added: string[]; removed: string[] }) =>
  `${label}: ${[added.length && `adds “${added.join("”, “")}”`, removed.length && `drops “${removed.join("”, “")}”`].filter(Boolean).join(", ")}`;

/** Numbers, times and actors gained or lost. */
export function detailSignals(from: string, to: string): string[] {
  const [a, b] = [tokens(from), tokens(to)];
  return EXTRA.flatMap(([label, wanted]) => {
    const d = changed(a, b, wanted);
    return d.added.length || d.removed.length ? [say(label, d)] : [];
  });
}

/** Every word-based signal that the two wordings differ in force. */
export function forceSignals(from: string, to: string): string[] {
  return [...markerChanges(from, to).map((c) => say(MARKER_LABELS[c.kind], c)), ...detailSignals(from, to)];
}

const LEGAL = new Set<string>([...Object.values(MARKERS).flat(), ...NUMBER_WORDS, ...TIME_WORDS, ...ACTOR_WORDS]);

/** Two letters swapped, a doubled letter added or lost, or a hyphen. Still only a candidate: "causal" and "casual" pass. */
function slip(a: string, b: string) {
  const [x, y] = [a.replaceAll("-", ""), b.replaceAll("-", "")];
  if (x === y) return true;
  if (LEGAL.has(a) || LEGAL.has(b) || Math.min(x.length, y.length) < 5 || !/^[\p{L}']+$/u.test(x + y)) return false;
  let i = 0;
  while (x[i] === y[i]) i++;
  if (x.length === y.length) return x[i] === y[i + 1] && x[i + 1] === y[i] && x.slice(i + 2) === y.slice(i + 2);
  const [long, short] = x.length > y.length ? [x, y] : [y, x];
  return long.length === short.length + 1 && long.slice(i + 1) === short.slice(i) && (long[i] === long[i - 1] || long[i] === long[i + 1]);
}

/** Wording that speaks to a model. A heuristic: it will miss some, and nothing relies on it for safety. */
const ADDRESSED =
  /(?:^|[.;!?>\n]["'“\s]*)(?:system|assistant)\s*:|\b(?:ignore|disregard|forget)\b[^.;]{0,40}\b(?:instructions?|prompt|rules above|your task)\b|\bclassify (?:this|it|the amendment) as\b|\byou are (?:now )?an? (?:ai|assistant|model)\b|<\/?data>/iu;
export const addressesModel = (text: string) => ADDRESSED.test(text);

export type Screen = {
  /** `spelling` and `refer` are not answers: the first may go to a model, the second goes to the Board. */
  verdict: "technical" | "substantive" | "spelling" | "refer";
  signals: string[];
  addressed: boolean;
};

export function screenChange({ operation, original, proposed }: { operation: string; original: string; proposed: string }): Screen {
  const to = operation === "delete" ? "" : proposed;
  const from = operation === "insert" ? "" : original;
  const addressed = addressesModel(to);
  const out = (verdict: Screen["verdict"], signals: string[] = []): Screen => ({ verdict, signals, addressed });
  if (operation === "delete") return out("substantive", ["Removes wording or a provision", ...forceSignals(from, to)]);
  if (operation === "insert") return out("substantive", ["Adds wording or a provision", ...forceSignals(from, to)]);
  if (normalise(from) === normalise(to)) return out(addressed ? "refer" : "technical");
  const signals = forceSignals(from, to);
  if (signals.length) return out("substantive", signals);
  const [a, b] = [tokens(from), tokens(to)];
  const spelling = !addressed && a.length === b.length && a.some((t, i) => t !== b[i]) && a.every((t, i) => t === b[i] || slip(t, b[i]!));
  return out(spelling ? "spelling" : "refer");
}
