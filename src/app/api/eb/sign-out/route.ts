import { recordAudit } from "@/server/audit";
import { resolveSession, revokeSession } from "@/server/auth/sessions";
import { revokeRehearsalAccess } from "@/server/crisis/rehearsal";
import { getDb } from "@/server/db/client";
import { readCookieValue, readForm, seeOther, sessionCookie } from "@/server/web";

export async function POST(request: Request) {
  const form = await readForm(request, { privateOnly: true });
  if (form instanceof Response) return form;
  const token = readCookieValue(request, "eb");
  const db = getDb();
  const who = resolveSession(db, "eb", token);
  if (token && who) {
    db.transaction(() => {
      revokeSession(db, token);
      // Test access opened by this chair ends with their sign-out.
      revokeRehearsalAccess(db, { issuedBy: who.id });
      recordAudit(db, { actorKind: "eb", actorId: who.id, actorLabel: who.name, action: "auth.eb.signed_out" });
    });
  }
  return seeOther("/login", sessionCookie("eb", null, request));
}
