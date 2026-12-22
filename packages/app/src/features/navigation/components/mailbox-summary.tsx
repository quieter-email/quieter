import { cn } from "@quieter/ui/cn";

export type MailboxSummaryItem = {
  displayName: string | null;
  emailAddress: string;
  /** Zero hides the count. */
  unread: number;
};

export const MailboxSummary = ({
  className,
  mailbox,
}: {
  className?: string;
  mailbox: MailboxSummaryItem;
}) => {
  const trimmedDisplayName = mailbox.displayName?.trim();
  const displayName =
    trimmedDisplayName === undefined || trimmedDisplayName === ""
      ? null
      : trimmedDisplayName;
  return (
    <span className={cn("flex min-h-8 min-w-0 items-center gap-2", className)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body-sm/4 text-fg">
          {displayName ?? mailbox.emailAddress}
        </span>
        {displayName !== null && (
          <span className="block truncate text-caption/4 text-muted-fg">
            {mailbox.emailAddress}
          </span>
        )}
      </span>
      {mailbox.unread > 0 && (
        <span className="shrink-0 text-right text-caption text-fg tabular-nums">
          <span aria-hidden>
            {mailbox.unread > 99 ? "99+" : String(mailbox.unread)}
          </span>
          <span className="sr-only">{mailbox.unread} unread</span>
        </span>
      )}
    </span>
  );
};
