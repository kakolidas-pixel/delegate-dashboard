/**
 * One extraction at a time, in a child process with a memory ceiling and a time
 * limit. The queue is the document table, so a restart loses nothing.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PageText } from "../../lib/resolution/types";
import type { Db } from "../db/client";
import { announceDocuments } from "../realtime/bus";
import { claimNext, finishExtraction, recoverInterrupted } from "./service";
import { pathOf } from "./storage";

const TIMEOUT_MS = Number(process.env.EXTRACTION_TIMEOUT_MS ?? 5 * 60_000);
const MEMORY_MB = Number(process.env.EXTRACTION_MEMORY_MB ?? 1024);
const OUTPUT_LIMIT = 20 * 1024 * 1024;

export type Result = { pages: PageText[] } | { error: string };

export function runWorker(input: string, timeoutMs = TIMEOUT_MS): Promise<Result> {
  const dir = mkdtempSync(join(tmpdir(), "secretariat-extract-"));
  const output = join(dir, "result.json");
  return new Promise<Result>((done) => {
    const child = spawn(
      process.execPath,
      [`--max-old-space-size=${MEMORY_MB}`, "--import", "tsx", join(/* turbopackIgnore: true */ process.cwd(), "src/server/documents/worker.ts"), input, output],
      // No secrets reach the process that parses an untrusted file.
      { stdio: ["ignore", "ignore", "inherit"], env: { PATH: process.env.PATH, NODE_ENV: process.env.NODE_ENV } },
    );
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    const finish = () => {
      clearTimeout(timer);
      try {
        if (timedOut) return done({ error: "Reading the document took too long and was stopped." });
        if (statSync(output).size > OUTPUT_LIMIT) return done({ error: "The document holds more text than can be processed." });
        done(JSON.parse(readFileSync(output, "utf8")) as Result);
      } catch {
        done({ error: "Reading the document failed. It may be too large or damaged." });
      }
    };
    child.on("error", finish);
    child.on("exit", finish);
  }).finally(() => rmSync(dir, { recursive: true, force: true }));
}

const holder = globalThis as unknown as { secretariatQueue?: { busy: boolean; recovered: boolean } };
const state = (holder.secretariatQueue ??= { busy: false, recovered: false });

/** Starts work if there is any and none is running. Safe to call at any time. */
export async function kickQueue(db: Db): Promise<void> {
  if (!state.recovered) {
    state.recovered = true;
    recoverInterrupted(db);
  }
  if (state.busy) return;
  state.busy = true;
  try {
    for (let job = claimNext(db); job; job = claimNext(db)) {
      announceDocuments();
      finishExtraction(db, job.id, await runWorker(pathOf(job.storageKey)));
      announceDocuments();
    }
  } catch (error) {
    console.error("Extraction queue stopped", error);
  } finally {
    state.busy = false;
  }
}
