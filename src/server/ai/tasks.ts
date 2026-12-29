/**
 * What each question is given, the strict shape of its answer, and how a long
 * document is read in pieces. No answer has a field for new wording.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { READINGS, routeOf, type AiFeature, type AiSettings, type Reading } from "../../lib/ai";
import { segment, sizeOf, type Item } from "../../lib/resolution/segment";
import { checkCrisisAnswer, CRISIS_OUTPUTS, isCrisisKind, type CrisisInputs, type CrisisKind, type Submission } from "./crisis-tasks";
import { PROMPTS, SHARED_VERSION, systemPrompt, type LanguageTask } from "./prompts";
import { AiError, type AiProvider } from "./provider";

export type Side = { operation: string; target: string; original: string; proposed: string };
/** A resolution as clause blocks, each a clause with its subclauses. */
export type DocumentInput = { title: string; blocks: Item[][] };
export type Inputs = CrisisInputs & {
  structure: { title: string; outline: string[]; lines: { n: number; page: number | null; note: string }[] };
  doc_summary: DocumentInput;
  doc_checks: DocumentInput;
  doc_contradictions: DocumentInput;
  doc_redundancy: DocumentInput;
  doc_ambiguity: DocumentInput;
  doc_crossref: DocumentInput & { other: DocumentInput };
  amendment_summary: { amendment: Side };
  amendment_implications: { amendment: Side; before: string; after: string; changedWords: string };
  /** `of` is how many clauses the resolution has besides the one amended; only related ones are sent. */
  amendment_consistency: { after: string; blocks: Item[][]; of: number };
  equivalence: { a: Side; b: Side };
  conflict: { a: Side; b: Side };
  materiality: { amendment: Side };
  /** Every open proposal once. Compared by embedding only: no language model, and no request per pair. */
  retrieval: { items: { n: number; text: string }[] };
};

export const CATEGORIES = ["space governance", "military artificial intelligence", "verification and compliance", "transparency and reporting", "export and technology control", "international humanitarian law", "capacity building and institutions", "other"] as const;
export const ENTITY_TYPES = ["state", "organisation", "instrument", "body", "other"] as const;

const note = z.string().max(600);
const phrases = z.array(z.string().max(120)).max(8);
const confidence = z.enum(["low", "medium", "high"]);
const flagsOf = <const C extends readonly [string, ...string[]]>(categories: C) =>
  z.strictObject({ flags: z.array(z.strictObject({ category: z.enum(categories), clauses: z.array(z.string().max(12)).max(8), explanation: z.string().max(500), confidence })).max(12) });

export const OUTPUTS = {
  ...CRISIS_OUTPUTS,
  structure: z.strictObject({
    items: z
      .array(z.strictObject({ n: z.number().int(), reading: z.enum(Object.keys(READINGS) as [Reading, ...Reading[]]), reason: note }))
      .max(20),
  }),
  doc_summary: z.strictObject({ summary: z.string().max(1200), category: z.enum(CATEGORIES), entities: z.array(z.strictObject({ name: z.string().max(120), type: z.enum(ENTITY_TYPES) })).max(30) }),
  doc_checks: flagsOf(["omission", "ambiguity", "formatting"]),
  doc_contradictions: flagsOf(["contradiction", "scope"]),
  doc_redundancy: flagsOf(["redundancy"]),
  doc_ambiguity: flagsOf(["ambiguity"]),
  doc_crossref: flagsOf(["contradiction", "scope"]),
  amendment_summary: z.strictObject({ summary: z.string().max(500) }),
  amendment_implications: z.strictObject({
    changes: z.array(z.strictObject({ aspect: z.enum(["obligation", "permission", "prohibition", "declaration", "scope", "timing", "actor", "condition", "other"]), explanation: z.string().max(400) })).max(8),
    confidence,
  }),
  amendment_consistency: flagsOf(["contradiction", "redundancy", "scope"]),
  equivalence: z.strictObject({ verdict: z.enum(["equivalent", "different", "unsure"]), differences: phrases, reason: note }),
  conflict: z.strictObject({ relation: z.enum(["conflicting", "complementary", "independent", "unsure"]), terms: phrases, explanation: note }),
  materiality: z.strictObject({ suggestion: z.enum(["technical", "substantive", "unsure"]), markers: phrases, reason: note }),
  retrieval: z.strictObject({ pairs: z.array(z.strictObject({ a: z.number().int(), b: z.number().int(), similarity: z.number() })) }),
};

/** A pair below this is not suggested. It only decides what a person, or the model, is asked to look at. */
export const RETRIEVAL_FLOOR = 0.75;
const NEIGHBOURS = 3;
export type Outputs = { [K in AiFeature]: z.output<(typeof OUTPUTS)[K]> };
export type Flag = { category: string; clauses: string[]; explanation: string; confidence: "low" | "medium" | "high" };
/**
 * What is stored: the answer, and for equivalence how close the two texts sit as
 * embeddings; for a document read in pieces, how many there were; and how many
 * findings were thrown away for citing clauses that were not sent.
 */
export type Stored<K extends AiFeature = AiFeature> = Outputs[K] & { similarity?: number; pieces?: number; dropped?: number };

/** Angle brackets are escaped, so nothing in the data can close the block around it. */
export const renderData = (input: unknown) => `<data>\n${JSON.stringify(input, null, 1).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e")}\n</data>`;

/**
 * Everything that decides an answer. `identity` names the document and version
 * asked about, and any other referred to; the input is their content.
 */
export function cacheKey(kind: AiFeature, input: unknown, settings: AiSettings, identity: unknown = null) {
  const { model, maxTokens } = routeOf(settings, kind);
  return createHash("sha256")
    .update(
      JSON.stringify([
        kind,
        kind === "retrieval" ? null : [PROMPTS[kind as LanguageTask].version, SHARED_VERSION, settings.temperature, settings.contextTokens, maxTokens],
        model,
        kind === "equivalence" ? settings.embeddingModel : null,
        identity,
        input,
      ]),
    )
    .digest("hex");
}

function cosine(a: number[], b: number[]) {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    aa += a[i]! ** 2;
    bb += b[i]! ** 2;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

/** Three characters a token overestimates English, on the safe side. */
const CHARS_PER_TOKEN = 3;

type Run = { settings: AiSettings; provider: AiProvider; signal: AbortSignal; kind: LanguageTask };

/** Characters of data one request can carry beside its instruction and its answer. */
export function roomFor(kind: LanguageTask, settings: AiSettings) {
  return (settings.contextTokens - routeOf(settings, kind).maxTokens) * CHARS_PER_TOKEN - systemPrompt(kind).length - 60;
}

/** One request. Refuses rather than let Ollama drop the start of the text, which would lose a "not". */
async function ask<K extends AiFeature>({ settings, provider, signal, kind }: Run, input: unknown): Promise<Outputs[K]> {
  const system = systemPrompt(kind);
  const user = renderData(input);
  const { model, maxTokens } = routeOf(settings, kind);
  if (Math.ceil((system.length + user.length) / CHARS_PER_TOKEN) + maxTokens > settings.contextTokens)
    throw new AiError("too_long", "The text is too long for the context size set. Compare it by hand, or raise the context size in Settings.");
  const schema = OUTPUTS[kind] as unknown as z.ZodType<Outputs[K]>;
  const answer = await provider.analyse({
    model,
    system,
    user,
    schema,
    contextTokens: settings.contextTokens,
    maxTokens,
    temperature: settings.temperature,
    threads: settings.threads,
    keepAliveMinutes: settings.keepAliveMinutes,
    signal,
  });
  const checked = schema.safeParse(answer);
  if (!checked.success) throw new AiError("malformed", "The model's answer was not in the required form and was discarded.");
  return checked.data;
}

/** Pieces that leave room for the title and framing around them. */
function pieces(run: Run, blocks: Item[][], share = 1) {
  const budget = Math.floor((roomFor(run.kind, run.settings) - 500) * share);
  if (budget < 200) throw new AiError("too_long", "The context size set is too small for this question. Raise it in Settings.");
  return segment(blocks, budget);
}

/** Findings about clauses that were sent, each once. */
function gather(answers: { flags: Flag[] }[], sent: Set<string>) {
  const seen = new Set<string>();
  const flags: Flag[] = [];
  let dropped = 0;
  for (const flag of answers.flatMap((a) => a.flags)) {
    if (!flag.clauses.length || !flag.clauses.every((c) => sent.has(c))) dropped++;
    else {
      const key = `${flag.category}:${[...flag.clauses].sort().join()}`;
      if (!seen.has(key)) flags.push(flag);
      seen.add(key);
    }
  }
  return { flags, dropped };
}
const refsOf = (blocks: Item[][]) => new Set(blocks.flat().map((i) => i.ref));

/** Each piece with each other piece, so that clauses far apart are still read together. */
const pairsOf = <T>(list: T[]) => (list.length < 2 ? [list] : list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b])));

/** Summaries of pieces are summarised in turn, in as many rounds as it takes to fit one request. */
async function reduce<K extends "doc_summary" | "crisis_summary">(run: Run, parts: { of: string; summary: string }[], extra: object): Promise<Outputs[K]> {
  for (let round = 0; ; round++) {
    const room = roomFor(run.kind, run.settings) - 500;
    const groups: (typeof parts)[] = [];
    let used = 0;
    for (const part of parts) {
      const size = JSON.stringify(part, null, 1).length + 2;
      if (!groups.length || used + size > room) {
        groups.push([]);
        used = 0;
      }
      groups.at(-1)!.push(part);
      used += size;
    }
    if (groups.length === 1) return ask<K>(run, { ...extra, parts });
    if (groups.length === parts.length || round > 5) throw new AiError("too_long", "The document is too long to summarise at this context size. Raise it in Settings.");
    const next = [];
    for (const group of groups) next.push({ of: `${group[0]!.of} to ${group.at(-1)!.of}`, summary: (await ask<K>(run, { ...extra, parts: group })).summary });
    parts = next;
  }
}

async function summarise(run: Run, input: DocumentInput): Promise<Stored<"doc_summary">> {
  const split = pieces(run, input.blocks);
  const answers: Outputs["doc_summary"][] = [];
  for (const clauses of split) answers.push(await ask<"doc_summary">(run, { title: input.title, clauses }));
  if (answers.length === 1) return { ...answers[0]!, pieces: 1 };
  const whole = await reduce<"doc_summary">(
    run,
    answers.map((a, i) => ({ of: `${split[i]![0]!.ref}-${split[i]!.at(-1)!.ref}`, summary: a.summary })),
    { title: input.title },
  );
  const entities = [...new Map([...answers, whole].flatMap((a) => a.entities).map((e) => [e.name.toLowerCase(), e])).values()];
  return { ...whole, entities: entities.slice(0, 30), pieces: split.length };
}

/** Submissions divided so that each request holds them whole or in numbered parts. */
function submissionPieces(run: Run, submissions: Submission[]) {
  const blocks = submissions.map((s) => [{ ref: String(s.n), text: s.text }]);
  const header = Math.max(...submissions.map((s) => sizeOf({ ref: "", text: `${s.title}${s.from}${s.type}` }))) + 80;
  return segment(blocks, Math.max(200, roomFor(run.kind, run.settings) - 500 - header * submissions.length)).map((piece) =>
    piece.map((item) => ({ ...submissions.find((s) => String(s.n) === item.ref)!, text: item.text, ...(item.part ? { part: item.part } : {}) })),
  );
}

export async function runTask<K extends AiFeature>(kind: K, input: Inputs[K], provider: AiProvider, settings: AiSettings, signal: AbortSignal): Promise<Stored<K>> {
  if (kind === "retrieval") {
    const { items } = input as Inputs["retrieval"];
    const vectors = await provider.embed({ model: settings.embeddingModel, texts: items.map((i) => `clustering: ${i.text}`), signal });
    const found = new Map<string, Outputs["retrieval"]["pairs"][number]>();
    items.forEach((item, i) => {
      items
        .map((other, j) => ({ other, similarity: j === i ? -1 : Math.round(cosine(vectors[i]!, vectors[j]!) * 1000) / 1000 }))
        .filter((c) => c.similarity >= RETRIEVAL_FLOOR)
        .sort((x, y) => y.similarity - x.similarity)
        .slice(0, NEIGHBOURS)
        .forEach(({ other, similarity }) => {
          const [a, b] = [Math.min(item.n, other.n), Math.max(item.n, other.n)];
          found.set(`${a}:${b}`, { a, b, similarity });
        });
    });
    return { pairs: [...found.values()].sort((x, y) => y.similarity - x.similarity) } as unknown as Stored<K>;
  }
  const run: Run = { settings, provider, signal, kind: kind as LanguageTask };
  const done = (value: unknown) => value as Stored<K>;

  switch (kind as LanguageTask) {
    case "doc_summary":
      return done(await summarise(run, input as DocumentInput));
    case "doc_checks":
    case "doc_ambiguity": {
      const { title, blocks } = input as DocumentInput;
      const split = pieces(run, blocks);
      const answers = [];
      for (const clauses of split) answers.push(await ask<"doc_checks">(run, { title, clauses }));
      return done({ ...gather(answers, refsOf(blocks)), pieces: split.length });
    }
    case "doc_contradictions":
    case "doc_redundancy": {
      const { title, blocks } = input as DocumentInput;
      // Two pieces go in each request, so each is half the size, unless the whole fits in one.
      const whole = pieces(run, blocks);
      const split = whole.length === 1 ? whole : pieces(run, blocks, 0.5);
      const answers = [];
      for (const group of pairsOf(split)) answers.push(await ask<"doc_contradictions">(run, { title, clauses: group.flat() }));
      return done({ ...gather(answers, refsOf(blocks)), pieces: split.length });
    }
    case "doc_crossref": {
      const { title, blocks, other } = input as Inputs["doc_crossref"];
      const [mine, theirs] = [pieces(run, blocks, 0.5), pieces(run, other.blocks, 0.5)];
      const answers = [];
      for (const clauses of mine) for (const against of theirs) answers.push(await ask<"doc_crossref">(run, { title, clauses, otherTitle: other.title, other: against }));
      return done({ ...gather(answers, new Set([...refsOf(blocks), ...refsOf(other.blocks)])), pieces: mine.length * theirs.length });
    }
    case "amendment_consistency": {
      const { after, blocks } = input as Inputs["amendment_consistency"];
      const budget = roomFor(run.kind, settings) - JSON.stringify(after).length - 200;
      if (budget < 200) throw new AiError("too_long", "The amended clause is too long for the context size set.");
      const split = segment(blocks, budget);
      const answers = [];
      for (const clauses of split) answers.push(await ask<"amendment_consistency">(run, { after, clauses }));
      return done({ ...gather(answers, refsOf(blocks)), pieces: split.length });
    }
    case "crisis_summary": {
      const { submissions } = input as Inputs["crisis_summary"];
      const split = submissionPieces(run, submissions);
      const answers = [];
      for (const part of split) answers.push(await ask<"crisis_summary">(run, { submissions: part }));
      if (answers.length === 1) return done({ ...answers[0]!, pieces: 1 });
      const whole = await reduce<"crisis_summary">(run, answers.map((a, i) => ({ of: `part ${i + 1}`, summary: a.summary })), {});
      return done({ ...whole, pieces: split.length });
    }
    case "crisis_extraction": {
      const { submissions } = input as Inputs["crisis_extraction"];
      const split = submissionPieces(run, submissions);
      const answers: Outputs["crisis_extraction"][] = [];
      for (const part of split) answers.push(checkCrisisAnswer("crisis_extraction", input as Inputs["crisis_extraction"], await ask<"crisis_extraction">(run, { submissions: part })));
      const all = (pick: (a: Outputs["crisis_extraction"]) => string[]) => [...new Set(answers.flatMap(pick))].slice(0, 20);
      const unspecified = [...new Map(answers.flatMap((a) => a.unspecified).map((u) => [`${u.n}:${u.missing}`, u])).values()].slice(0, 20);
      return done({ actors: all((a) => a.actors), places: all((a) => a.places), resources: all((a) => a.resources), timing: all((a) => a.timing), unspecified, pieces: split.length });
    }
  }

  const answer = (await ask<K>(run, input)) as Stored<K>;
  if (isCrisisKind(kind)) return done(checkCrisisAnswer(kind as CrisisKind, input as never, answer));
  if (kind === "structure") {
    const asked = new Set((input as Inputs["structure"]).lines.map((l) => l.n));
    const given = (answer as Stored<"structure">).items.map((i) => i.n);
    if (new Set(given).size !== given.length || !given.every((n) => asked.has(n)))
      throw new AiError("malformed", "The model answered about lines it was not asked about. Its answer was discarded.");
  }
  if (kind === "equivalence") {
    const { a, b } = input as Inputs["equivalence"];
    try {
      const [first, second] = await provider.embed({
        model: settings.embeddingModel,
        // nomic-embed-text expects the task to be named.
        texts: [a, b].map((s) => `clustering: ${s.operation} ${s.proposed || s.original}`),
        signal,
      });
      answer.similarity = Math.round(cosine(first!, second!) * 1000) / 1000;
    } catch (error) {
      // The comparison stands without the score; a lost connection or a stop does not.
      if (!(error instanceof AiError) || !["model_missing", "provider", "malformed"].includes(error.kind)) throw error;
    }
  }
  return answer;
}
