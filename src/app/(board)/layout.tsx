import type { ReactNode } from "react";
import { BoardShell } from "@/components/board/BoardShell";
import { getDb } from "@/server/db/client";
import { getSnapshot } from "@/server/proceedings";
import { requireEB } from "@/server/web";

export default async function BoardLayout({ children }: { children: ReactNode }) {
  const member = await requireEB();
  return (
    <BoardShell initial={getSnapshot(getDb())} member={member.name}>
      {children}
    </BoardShell>
  );
}
