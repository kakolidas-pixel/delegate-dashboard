/**
 * The Directorate's workspaces. `key` follows "g" to open one from the keyboard.
 * A workspace with `ownMap` draws the map itself, so the central map steps aside.
 */
export const WORKSPACES = [
  { group: "Situation", slug: "", label: "Overview", key: "o", ownMap: false },
  { group: "Situation", slug: "world", label: "World Situation", key: "w", ownMap: true },
  { group: "Situation", slug: "nations", label: "National Registry", key: "n", ownMap: false },
  { group: "Situation", slug: "governance", label: "Economy and Governance", key: "e", ownMap: false },
  { group: "Inbox", slug: "submissions", label: "Collation", key: "c", ownMap: false },
  { group: "Inbox", slug: "adjudication", label: "Adjudication", key: "a", ownMap: false },
  { group: "Situation", slug: "intelligence", label: "Intelligence", key: "i", ownMap: false },
  { group: "Situation", slug: "systems", label: "Space and Cyber", key: "s", ownMap: false },
  { group: "Inbox", slug: "diplomacy", label: "Diplomacy", key: "d", ownMap: false },
  { group: "Publish", slug: "publications", label: "Publication", key: "p", ownMap: false },
  { group: "Publish", slug: "events", label: "Scheduling", key: "h", ownMap: false },
  { group: "Publish", slug: "broadcast", label: "Broadcast Control", key: "b", ownMap: true },
  { group: "Records", slug: "archive", label: "Historical Archive", key: "r", ownMap: false },
  { group: "Setup", slug: "scenarios", label: "Scenario Builder", key: "x", ownMap: true },
  { group: "Setup", slug: "administration", label: "Administration", key: "m", ownMap: false },
] as const;

/** The five headings the workspaces are found under, in the order a crisis turn runs. */
export const GROUPS = ["Situation", "Inbox", "Publish", "Records", "Setup"] as const;

export type Workspace = (typeof WORKSPACES)[number]["slug"];
export const hrefOf = (slug: string) => (slug ? `/crisis/${slug}` : "/crisis");
export const workspaceAt = (path: string) => WORKSPACES.find((w) => w.slug === (path.split("/")[2] ?? "")) ?? WORKSPACES[0];
