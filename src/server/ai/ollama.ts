/**
 * Ollama over its native HTTP API. The address must resolve only to this
 * machine, so committee text cannot leave it through a mistyped setting.
 */
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { z } from "zod";
import { AiError, type AiProvider, type AnalysisRequest, type ModelInfo } from "./provider";

const LOOPBACK = new BlockList();
LOOPBACK.addSubnet("127.0.0.0", 8);
LOOPBACK.addAddress("::1", "ipv6");

export const isLoopbackAddress = (address: string) => {
  const family = isIP(address);
  return !!family && LOOPBACK.check(address, family === 6 ? "ipv6" : "ipv4");
};
/** By name only, for reading a stored setting. Requests are checked against the resolved address. */
export const isLoopbackHost = (host: string) => {
  const bare = host.replace(/^\[|\]$/g, "");
  return bare === "localhost" || isLoopbackAddress(bare);
};

async function requireLocal(endpoint: string) {
  const host = new URL(endpoint).hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new AiError("unreachable", `The name ${host} could not be found.`);
    }
  }
  if (!addresses.length || !addresses.every(isLoopbackAddress))
    throw new AiError("endpoint", `${host} is not this machine. Use http://127.0.0.1:11434.`);
}

const Version = z.object({ version: z.string() });
const Tags = z.object({ models: z.array(z.object({ name: z.string(), size: z.number().optional() })) });
const Chat = z.object({ message: z.object({ content: z.string() }), done_reason: z.string().optional() });
const Embeddings = z.object({ embeddings: z.array(z.array(z.number()).min(1)) });

const REPLY_LIMIT = 4 * 1024 * 1024;
const PROBE_MS = 8000;

export class OllamaProvider implements AiProvider {
  constructor(private readonly endpoint: string) {}

  private async call<T>(path: string, shape: z.ZodType<T>, body?: unknown, signal?: AbortSignal): Promise<T> {
    await requireLocal(this.endpoint);
    let response: Response;
    let text: string;
    try {
      response = await fetch(new URL(path, this.endpoint), {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        // A redirect could lead anywhere.
        redirect: "error",
        signal,
      });
      text = await response.text();
    } catch {
      // The reason the caller aborted is on the signal.
      if (signal?.aborted) {
        const reason: unknown = signal.reason;
        const timedOut = reason instanceof Error && reason.name === "TimeoutError";
        throw new AiError(timedOut ? "timeout" : "cancelled", timedOut ? "The model did not answer in time." : "Stopped.");
      }
      throw new AiError("unreachable", "Ollama could not be reached on this machine.");
    }
    if (response.status === 404 && /model/i.test(text)) throw new AiError("model_missing", "That model is not installed in Ollama.");
    if (!response.ok) throw new AiError("provider", `Ollama answered ${response.status}.`);
    if (text.length > REPLY_LIMIT) throw new AiError("malformed", "The reply was far too large.");
    try {
      return shape.parse(JSON.parse(text));
    } catch {
      throw new AiError("malformed", "Ollama sent a reply that was not understood.");
    }
  }

  async testConnection(signal: AbortSignal = AbortSignal.timeout(PROBE_MS)) {
    const started = performance.now();
    try {
      const { version } = await this.call("/api/version", Version, undefined, signal);
      return { ok: true as const, version, latencyMs: Math.round(performance.now() - started) };
    } catch (error) {
      return { ok: false as const, error: error instanceof AiError ? error : new AiError("provider", "The test failed.") };
    }
  }

  async listModels(signal: AbortSignal = AbortSignal.timeout(PROBE_MS)): Promise<ModelInfo[]> {
    const { models } = await this.call("/api/tags", Tags, undefined, signal);
    return models.map((m) => ({ name: m.name, sizeBytes: m.size ?? null }));
  }

  async analyse<T>({ model, system, user, schema, format, contextTokens, maxTokens, temperature, threads, keepAliveMinutes, signal }: AnalysisRequest<T>): Promise<T> {
    const reply = await this.call(
      "/api/chat",
      Chat,
      {
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        stream: false,
        // No extended reasoning. Set here, not by a marker in the prompt.
        think: false,
        format: z.toJSONSchema(format ?? schema),
        options: { temperature, seed: 1, num_ctx: contextTokens, num_predict: maxTokens, num_thread: threads },
        keep_alive: `${keepAliveMinutes}m`,
      },
      signal,
    );
    if (reply.done_reason === "length") throw new AiError("malformed", "The reply was cut off before it finished.");
    try {
      return schema.parse(JSON.parse(reply.message.content));
    } catch {
      throw new AiError("malformed", "The model's answer was not in the required form and was discarded.");
    }
  }

  async embed({ model, texts, signal }: { model: string; texts: string[]; signal?: AbortSignal }): Promise<number[][]> {
    const { embeddings } = await this.call("/api/embed", Embeddings, { model, input: texts, truncate: false }, signal);
    if (embeddings.length !== texts.length || embeddings.some((e) => e.length !== embeddings[0]!.length))
      throw new AiError("malformed", "Ollama returned the wrong number of embeddings.");
    return embeddings;
  }
}
