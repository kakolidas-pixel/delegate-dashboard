/**
 * How a screen stays current: the socket says something changed, a poll covers
 * what the socket missed, and a silent link is dropped and remade. Kept apart
 * from the page so that loss and recovery can be tested without a browser.
 */
export const POLL_MS = 5000;
export const SILENCE_MS = 12_000;
export const MAX_RETRY_MS = 8000;

export type SocketLike = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  close: () => void;
};
export type Link<T extends { nextChangeAt: number | null; now: number }> = {
  /** Resolves null when the server cannot be reached. */
  load: () => Promise<{ status: number; body?: T } | null>;
  open: () => SocketLike;
  onFeed: (feed: T) => void;
  onLost: (lost: boolean) => void;
  /** The screen's pairing has ended. */
  onUnpaired: () => void;
};

export function connectFeed<T extends { nextChangeAt: number | null; now: number }>(link: Link<T>) {
  let stopped = false;
  let socket: SocketLike | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let due: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let asked = 0;
  let applied = 0;

  async function refresh() {
    if (stopped) return;
    const request = ++asked;
    const response = await link.load().catch(() => null);
    // An answer overtaken by a later one is old news.
    if (stopped || request < applied) return;
    if (response?.status === 401) return link.onUnpaired();
    const feed = response?.status === 200 ? response.body : undefined;
    link.onLost(!feed);
    if (!feed) return;
    applied = request;
    clearTimeout(due);
    if (feed.nextChangeAt !== null) due = setTimeout(refresh, Math.max(250, feed.nextChangeAt - feed.now + 50));
    link.onFeed(feed);
  }

  function connect() {
    const current = link.open();
    socket = current;
    const hear = () => {
      clearTimeout(silence);
      silence = setTimeout(() => drop(current), SILENCE_MS);
    };
    current.onmessage = (event) => {
      attempts = 0;
      hear();
      let type: unknown;
      try {
        type = (JSON.parse(String(event.data)) as { type?: unknown }).type;
      } catch {
        return;
      }
      // "ready" covers anything missed while disconnected, including a server restart.
      if (type === "ready" || type === "changed") void refresh();
    };
    current.onclose = (event) => {
      if (event.code === 4001) return link.onUnpaired();
      drop(current);
    };
    hear();
  }

  /** A link that has gone quiet may never report its own closing, so it is not waited for. */
  function drop(dead: SocketLike) {
    if (stopped || socket !== dead) return;
    socket = undefined;
    dead.onmessage = dead.onclose = null;
    dead.close();
    clearTimeout(silence);
    link.onLost(true);
    retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, MAX_RETRY_MS));
  }

  connect();
  const every = setInterval(refresh, POLL_MS);
  return {
    refresh,
    stop() {
      stopped = true;
      clearInterval(every);
      clearTimeout(retry);
      clearTimeout(silence);
      clearTimeout(due);
      socket?.close();
    },
  };
}
