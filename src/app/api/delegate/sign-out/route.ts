import { recordAudit } from "@/server/audit";
import { resolveSession, revokeSession } from "@/server/auth/sessions";
import { getDb } from "@/server/db/client";
import { readCookieValue, readForm, seeOther, sessionCookie } from "@/server/web";

export async function POST(request: Request) {
  const form = await readForm(request, { privateOnly: false });
  if (form instanceof Response) return form;
  const token = readCookieValue(request, "delegate");
  const db = getDb();
  const who = resolveSession(db, "delegate", token);
  if (token && who) {
    db.transaction(() => {
      revokeSession(db, token);
      recordAudit(db, { actorKind: "delegate", actorId: who.id, actorLabel: who.name, action: "auth.delegate.signed_out" });
    });
  }
  return seeOther("/delegate", sessionCookie("delegate", null, request));
}
