import {
  Alert02Icon,
  Calendar03Icon,
  Edit02Icon,
  Link01Icon,
  Loading03Icon,
  Mail01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { linearToolCallInputSchema } from "@quieter/ai/chat-agent";
import { sendMailInputSchema } from "@quieter/ai/chat-tools";
import { MailReference } from "@quieter/app/features/chat/components/mail-reference";
import {
  actionEffects,
  describeActionName,
  humanizeToolName,
  presentActionPreview,
} from "@quieter/app/features/chat/domain/chat-tools";
import { formatActivityTime } from "@quieter/app/features/chat/domain/tool-activity";
import type {
  ChatActivitySegment,
  ExceptionalActivity,
  RoutineActivity,
} from "@quieter/app/features/chat/domain/tool-activity";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Icon } from "@quieter/ui/icon";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";

const categoryIcons = {
  calendar: Calendar03Icon,
  connection: Link01Icon,
  draft: Edit02Icon,
  mail: Mail01Icon,
  search: Search01Icon,
  workspace: Mail01Icon,
};

const ActivityApproval = ({
  activity,
  isStreaming,
}: {
  activity: Extract<ExceptionalActivity, { kind: "approval" }>;
  isStreaming: boolean;
}) => {
  const { approval } = activity;
  const review = approval?.calendarReview;
  const account = approval?.connectorReview ?? approval?.linearReview;
  const actionReview = approval?.actionReview;
  const isActionChange = approval?.toolName === "quieter_change";
  const command = linearToolCallInputSchema.safeParse(activity.input);
  const send =
    approval?.toolName === "send_mail"
      ? sendMailInputSchema.safeParse(activity.input).data?.draft
      : undefined;
  const canReview =
    review !== undefined ||
    account !== undefined ||
    actionReview !== undefined ||
    send !== undefined;
  const details: [string, string][] = [];
  let consequence =
    "Review this change before continuing. It may permanently remove content.";
  let destructive = true;
  let confirmLabel = review ? "Delete event" : "Confirm";
  let fullDetails: string | null = isActionChange
    ? null
    : JSON.stringify(activity.input, null, 2);
  let moreDetails = false;
  if (send) {
    details.push(
      ["From", send.senderAddress ?? "Current mailbox"],
      ["To", send.to || "None"],
      ...(send.cc ? [["Cc", send.cc] satisfies [string, string]] : []),
      ...(send.bcc ? [["Bcc", send.bcc] satisfies [string, string]] : []),
      ["Subject", send.subject || "No subject"],
      ["Message", send.bodyText || "See the open draft"]
    );
    consequence = "Review the recipients and the open draft before sending.";
    destructive = false;
    confirmLabel = "Send email";
    fullDetails = null;
  } else if (actionReview) {
    const effect = actionEffects[actionReview.effect];
    const preview = presentActionPreview(actionReview.preview);
    details.push(...preview.fields);
    ({ confirm: confirmLabel, consequence, destructive } = effect);
    fullDetails = preview.json;
    moreDetails = preview.truncated;
  } else if (isActionChange) {
    consequence = "This change needs a preview before it can be confirmed.";
  } else if (review) {
    details.push(
      ["When", formatActivityTime(review.time)],
      ["Account", review.account.email ?? review.account.name],
      ["Calendar", review.calendar.name],
      [
        "Applies to",
        {
          event: "This event",
          occurrence: "This occurrence only",
          series: "The entire series",
        }[review.scope],
      ]
    );
    consequence = {
      event: "This permanently removes the event. Guests will be notified.",
      occurrence:
        "This permanently removes this occurrence. Guests will be notified.",
      series:
        "This permanently removes every occurrence in the series. Guests will be notified.",
    }[review.scope];
  } else if (command.success) {
    for (const [key, value] of Object.entries(command.data.arguments)) {
      const target = /(?:^id$|Id$|_id$|^item$|^target$|^path$)/u.test(key);
      if (
        typeof value === "string" &&
        (target ||
          ["title", "name", "identifier", "content", "reason"].includes(key))
      ) {
        const label =
          humanizeToolName(
            key
              .replaceAll(/(?<=[a-z\d])(?=[A-Z])/gu, " ")
              .replace(/(?:[_\s-]?id)$/iu, "")
          ) || "Affected item";
        details.push([target ? label : humanizeToolName(key), value]);
      }
    }
  }

  return (
    <Surface className="my-3">
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <Icon
            icon={review ? Calendar03Icon : Alert02Icon}
            size={18}
            tone={destructive ? "destructive" : "muted"}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <Text size="body" weight="medium">
              {actionReview
                ? describeActionName(actionReview.action)
                : activity.title}
            </Text>
            <Text size="sm" tone="muted">
              {consequence}
            </Text>
          </div>
        </div>
        {account ? (
          <Text className="wrap-anywhere" size="sm" tone="muted">
            {[account.account, account.workspace].filter(Boolean).join(", ")}
          </Text>
        ) : null}
        {details.length > 0 ? (
          <dl className="space-y-2">
            {details.map(([label, value]) => (
              <div className="space-y-0.5" key={`${label}:${value}`}>
                <dt className="text-caption text-muted-fg">{label}</dt>
                <dd className="text-body-sm wrap-anywhere whitespace-pre-wrap text-fg">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
        {moreDetails ? (
          <Text size="sm" tone="muted">
            More details are in the full preview.
          </Text>
        ) : null}
        {canReview || isActionChange ? null : (
          <Text size="sm" tone="muted">
            The destination and affected item need to be checked before this
            action can be confirmed.
          </Text>
        )}
        {review || fullDetails === null ? null : (
          <Collapsible>
            <CollapsibleTrigger variant="text">
              {actionReview ? "Full preview" : "Full action details"}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="min-h-0 overflow-hidden">
                <pre className="mt-2 max-h-64 overflow-auto text-caption wrap-anywhere whitespace-pre-wrap text-muted-fg">
                  <code>{fullDetails}</code>
                </pre>
              </div>
            </CollapsiblePanel>
          </Collapsible>
        )}
        {approval ? (
          <ActionFooter>
            <Button
              disabled={isStreaming}
              onClick={() => {
                approval.deny();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Cancel
            </Button>
            <Button
              disabled={isStreaming || !canReview}
              onClick={() => {
                approval.approve();
              }}
              size="sm"
              type="button"
              variant={destructive ? "destructive" : "default"}
            >
              {confirmLabel}
            </Button>
          </ActionFooter>
        ) : null}
      </div>
    </Surface>
  );
};

export const ToolActivity = ({
  activity,
  isStreaming,
}: {
  activity: Exclude<ChatActivitySegment, { kind: "text" }>;
  isStreaming: boolean;
}) => {
  if (activity.kind === "approval") {
    return <ActivityApproval activity={activity} isStreaming={isStreaming} />;
  }
  if (activity.kind === "failure") {
    return (
      <div aria-live="polite" className="flex items-start gap-2">
        <Icon
          aria-hidden
          className="mt-0.5"
          icon={Alert02Icon}
          tone="destructive"
        />
        <div className="min-w-0 flex-1 space-y-0.5">
          <Text size="sm" tone="destructive">
            {activity.title}
          </Text>
          <Text className="wrap-anywhere" size="caption" tone="muted">
            {activity.message}
          </Text>
          {activity.sources.length > 0 ? (
            <div className="flex min-w-0 flex-col items-start">
              {activity.sources.slice(0, 3).map((source) => (
                <MailReference inline key={source.messageId} reference={source}>
                  Open email
                </MailReference>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  const { steps } = activity;
  const current =
    steps.findLast((step) => step.phase === "running") ??
    steps.at(-1) ??
    steps[0];
  const sourcesById = new Map<string, RoutineActivity["sources"][number]>();
  for (const source of steps.flatMap((step) => step.sources)) {
    const previous = sourcesById.get(source.messageId);
    sourcesById.set(source.messageId, {
      ...previous,
      ...source,
      from: source.from?.trim() || previous?.from,
      subject: source.subject?.trim() || previous?.subject,
    });
  }
  const sources = [...sourcesById.values()];
  const icon =
    current.phase === "running"
      ? Loading03Icon
      : categoryIcons[current.category];

  if (
    steps.length === 1 &&
    current.context.length === 0 &&
    sources.length === 0
  ) {
    return (
      <output className="flex min-h-6 items-center gap-2">
        <Icon
          aria-hidden
          animation={current.phase === "running" ? "spin" : undefined}
          icon={icon}
          tone="muted"
        />
        <span className={cn({ "status-shimmer": current.phase === "running" })}>
          <Text as="span" size="sm" tone="muted">
            {current.title}
          </Text>
        </span>
      </output>
    );
  }

  return (
    <Collapsible>
      <CollapsibleTrigger className="max-w-full" variant="text">
        <Icon
          aria-hidden
          animation={current.phase === "running" ? "spin" : undefined}
          icon={icon}
        />
        <span
          aria-live="polite"
          className={cn("truncate", {
            "status-shimmer": current.phase === "running",
          })}
        >
          {current.title}
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel keepMounted={false} variant="transcript">
        <div className="min-h-0 space-y-3">
          <ol className="space-y-3">
            {steps.map((step) => (
              <li className="flex min-w-0 items-center gap-2" key={step.id}>
                <Icon
                  aria-hidden
                  animation={step.phase === "running" ? "spin" : undefined}
                  icon={
                    step.phase === "running"
                      ? Loading03Icon
                      : categoryIcons[step.category]
                  }
                  size={14}
                  tone="muted"
                />
                <Text
                  as="span"
                  className={cn("min-w-0", {
                    "wrap-anywhere": step.context.length > 0,
                  })}
                  size="caption"
                  title={[step.title, ...step.context].join("\n")}
                  tone="muted"
                  truncate={step.context.length === 0}
                >
                  {step.title}
                  {step.context.length > 0 ? (
                    <span className="ms-2"> {step.context.join(" ")}</span>
                  ) : null}
                </Text>
              </li>
            ))}
          </ol>
          {sources.length > 0 ? (
            <div className="flex min-w-0 flex-col items-start gap-1 ps-6">
              <ul className="w-full space-y-0.5">
                {sources.slice(0, 3).map((source) => (
                  <li key={source.messageId}>
                    <MailReference inline reference={source}>
                      Open email
                    </MailReference>
                  </li>
                ))}
              </ul>
              {sources.length > 3 ? (
                <Text size="caption" tone="muted">
                  {sources.length - 3} more emails in these results.
                </Text>
              ) : null}
            </div>
          ) : null}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
};
