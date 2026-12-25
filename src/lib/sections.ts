export const PRIMARY = [
  { href: "/chamber", label: "The Chamber", nav: "Now", note: "The floor, the speaker and the clock." },
  { href: "/register", label: "Delegation Register", nav: "Delegations", note: "Who is in the room, and their portal access." },
  { href: "/documents", label: "Document Registry", nav: "Documents", note: "White is the original, blue the verified text, pink the working text." },
  { href: "/amendments", label: "Amendment Ledger", nav: "Amendments", note: "Yellow slips await a decision." },
  { href: "/correspondence", label: "Correspondence", nav: "Correspondence", note: "Confidential chits addressed to the Board." },
  { href: "/records", label: "Record of Proceedings", nav: "Record", note: "Append-only. Corrections are new entries." },
] as const;

export const SECONDARY = [
  { href: "/crisis", label: "Crisis", nav: "Crisis", note: "The Crisis Directorate. Separate from committee proceedings." },
  { href: "/production", label: "Production", nav: "Screen", note: "What the wall shows now and next." },
  { href: "/settings", label: "Settings", nav: "Settings", note: "Sessions, speaking times, accounts and displays." },
] as const;

export const SECTIONS = [...PRIMARY, ...SECONDARY];
