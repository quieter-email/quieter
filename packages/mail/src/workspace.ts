export const consoleSettings = {
  "api-keys": "admin",
  domains: "admin",
  suppressions: "admin",
} as const;

export const consoleAccess = {
  ...consoleSettings,
  delivery: "admin",
  emails: "member",
  mailboxes: "member",
  members: "member",
  setup: "admin",
  start: "admin",
} as const;

export const isWorkspaceStart = (
  search: string,
  { includeMailSwitch = false }: { includeMailSwitch?: boolean } = {}
): boolean => {
  const params = new URLSearchParams(search);
  return [...params].every(
    ([key, value]) =>
      (key === "mailbox" && value === "inbox") ||
      (includeMailSwitch && key === "open" && value === "mail") ||
      (key === "query" && value === "")
  );
};

export const resolveWorkspace = ({
  preference,
  groups = [],
  search = "",
}: {
  preference: "mail" | "console" | null | undefined;
  groups?: readonly { mailboxes: readonly { provider: string }[] }[];
  search?: string;
}): "mail" | "console" => {
  if (!isWorkspaceStart(search)) {
    return "mail";
  }
  if (preference) {
    return preference;
  }
  const mailboxes = groups.flatMap((group) => group.mailboxes);
  return mailboxes.length > 0 &&
    mailboxes.every((mailbox) => mailbox.provider === "api")
    ? "console"
    : "mail";
};
