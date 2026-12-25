import type { ReactNode } from "react";
import { Shell } from "@/components/crisis/shell/Shell";
import { directorateStatus } from "@/server/crisis/directorate";
import { getDb } from "@/server/db/client";
import { requireEB } from "@/server/web";

export default async function CrisisLayout({ children }: { children: ReactNode }) {
  const member = await requireEB();
  return <Shell initial={directorateStatus(getDb(), member)}>{children}</Shell>;
}
