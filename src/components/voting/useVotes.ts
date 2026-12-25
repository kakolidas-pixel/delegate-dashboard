"use client";

import { useCallback, useEffect, useState } from "react";
import type { VoteBoard, VoteCommand } from "@/server/voting/service";
import { useProceedings } from "../proceedings/Provider";

export type SendVote = (command: VoteCommand) => Promise<boolean>;

/** The Board's live view of votes and resolutions, refetched whenever the record or a ballot moves. */
export function useVotes() {
  const { snapshot, documentsTick } = useProceedings();
  const [board, setBoard] = useState<VoteBoard | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/eb/votes", { cache: "no-store" }).catch(() => null);
    if (response?.ok) setBoard((await response.json()) as VoteBoard);
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(id);
  }, [refresh, documentsTick, snapshot.revision]);

  const send = useCallback<SendVote>(async (command) => {
    const response = await fetch("/api/eb/votes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command) }).catch(() => null);
    const body = (await response?.json().catch(() => null)) as (VoteBoard & { error?: string }) | null;
    if (body?.resolutions) setBoard(body);
    setProblem(response?.ok ? null : (body?.error ?? "The server did not answer. Check the vote before repeating the action."));
    return !!response?.ok;
  }, []);

  return { board, problem, send };
}
