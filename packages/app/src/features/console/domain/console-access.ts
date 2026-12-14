import type { ConsoleView } from "@quieter/app/route-search";

export const consoleAccess = {
  "api-keys": "admin",
  delivery: "admin",
  domains: "admin",
  emails: "member",
  mailboxes: "member",
  members: "member",
  setup: "member",
  start: "member",
  suppressions: "admin",
} as const satisfies Record<ConsoleView | "mailboxes", "admin" | "member">;
