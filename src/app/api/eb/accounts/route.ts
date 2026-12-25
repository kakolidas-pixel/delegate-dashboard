import { AccountCommand, AccountError, executeAccount, listAccounts } from "@/server/auth/accounts";
import { getDb } from "@/server/db/client";
import { asBoard, readJson, reply } from "@/server/portal/http";
import { readCookieValue } from "@/server/web";

export async function GET(request: Request) {
  const member = await asBoard(request);
  return member instanceof Response ? member : reply({ accounts: listAccounts(getDb()), me: member.id });
}

export async function POST(request: Request) {
  const member = await asBoard(request);
  if (member instanceof Response) return member;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const command = AccountCommand.safeParse(body.value);
  if (!command.success) return reply({ error: command.error.issues[0]?.message ?? "That request was not understood." }, 400);
  const db = getDb();
  try {
    const issued = executeAccount(db, member, command.data, readCookieValue(request, "eb"));
    return reply({ accounts: listAccounts(db), me: member.id, issued });
  } catch (error) {
    if (error instanceof AccountError) return reply({ error: error.message, accounts: listAccounts(db), me: member.id }, 422);
    throw error;
  }
}
