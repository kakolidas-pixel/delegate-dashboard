/**
 * Saving a draft as it is written: one save at a time, each against the revision
 * the last one produced. What has not reached the server is also kept in this
 * tab's storage, so that a reload or a lost connection does not lose it. No DOM
 * here; the screen supplies the sending and the storage.
 */
export type SaveResult = { ok: true; revision: number } | { ok: false; status: number; error: string };
export type SaveState = { state: "saved" | "unsaved" | "saving"; conflict: boolean; error: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PREFIX = "secretariat.draft.";
/** Keyed by delegation, so that a shared device never offers one delegation another's words. */
export const draftKey = (delegationId: number, documentId: string) => `${PREFIX}${delegationId}.${documentId}`;

export function forgetDrafts(store: Pick<Storage, "length" | "key" | "removeItem"> | undefined) {
  if (!store) return;
  for (let i = store.length - 1; i >= 0; i--) {
    const key = store.key(i);
    if (key?.startsWith(PREFIX)) store.removeItem(key);
  }
}

/** Worth trying again on its own: no connection, or a server that is busy. */
export const transient = (status: number) => status === 0 || status === 429 || status >= 500;

export class Autosaver<T> {
  private pending: T | null = null;
  private revision: number;
  private conflict = false;
  private error = "";
  private saving = false;
  private chain: Promise<boolean> = Promise.resolve(true);
  /** Failures worth retrying, counted so that the screen can schedule the next try. */
  retries = 0;

  constructor(
    private readonly options: {
      key: string;
      revision: number;
      /** What the server holds now. */
      saved: T;
      send: (content: T, revision: number) => Promise<SaveResult>;
      store?: Store;
      onState?: (state: SaveState) => void;
    },
  ) {
    this.revision = options.revision;
    const kept = this.read();
    if (!kept) return;
    if (JSON.stringify(kept.content) === JSON.stringify(options.saved)) {
      this.forget();
      return;
    }
    this.pending = kept.content;
    // Written against an older revision: someone saved since. The writer chooses.
    this.conflict = kept.revision !== options.revision;
  }

  get unsaved(): T | null {
    return this.pending;
  }
  get current(): number {
    return this.revision;
  }
  get busy(): boolean {
    return this.saving || this.pending !== null;
  }
  get snapshot(): SaveState {
    return { state: this.saving ? "saving" : this.pending ? "unsaved" : "saved", conflict: this.conflict, error: this.error };
  }

  change(content: T) {
    this.pending = content;
    this.write(content);
    this.emit();
  }

  /** Sends what is waiting. False if anything is still unsaved. */
  flush(): Promise<boolean> {
    this.chain = this.chain.then(() => this.sendPending());
    return this.chain;
  }

  private async sendPending(): Promise<boolean> {
    const next = this.pending;
    if (next === null) return true;
    if (this.conflict) return false;
    this.pending = null;
    this.saving = true;
    this.emit();
    const done = await this.options.send(next, this.revision).catch((): SaveResult => ({ ok: false, status: 0, error: "Not connected. Nothing was sent." }));
    this.saving = false;
    if (!done.ok) {
      this.pending ??= next;
      if (done.status === 409) this.conflict = true;
      this.error = done.status === 409 ? "" : done.error;
      if (transient(done.status)) this.retries += 1;
      this.emit();
      return false;
    }
    this.revision = done.revision;
    this.error = "";
    // Typing that arrived during the send is still to go.
    if (this.pending === null) this.forget();
    else this.write(this.pending);
    this.emit();
    return true;
  }

  /** The server has moved on by an action of this screen's own, such as sending. */
  advance(revision: number) {
    this.revision = revision;
  }
  clash() {
    this.conflict = true;
    this.emit();
  }
  keepMine(serverRevision: number) {
    this.conflict = false;
    this.revision = serverRevision;
    if (this.pending !== null) this.write(this.pending);
    this.emit();
    return this.flush();
  }
  discard() {
    this.pending = null;
    this.conflict = false;
    this.forget();
    this.emit();
  }

  private emit() {
    this.options.onState?.(this.snapshot);
  }
  private read(): { revision: number; content: T } | null {
    try {
      const value = JSON.parse(this.options.store?.getItem(this.options.key) ?? "null") as { revision?: unknown; content?: T } | null;
      return value && typeof value.revision === "number" && value.content ? { revision: value.revision, content: value.content } : null;
    } catch {
      return null;
    }
  }
  private write(content: T) {
    try {
      this.options.store?.setItem(this.options.key, JSON.stringify({ revision: this.revision, content }));
    } catch {
      // A full or closed store: saving to the server still works.
    }
  }
  private forget() {
    try {
      this.options.store?.removeItem(this.options.key);
    } catch {
      // Nothing to do.
    }
  }
}
