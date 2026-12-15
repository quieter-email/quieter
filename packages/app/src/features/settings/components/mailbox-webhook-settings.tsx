"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  CornerDownLeftIcon,
  Link01Icon,
  MoreHorizontalIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import {
  appEaseOut,
  appMotionDuration,
} from "@quieter/app/features/motion/app-motion";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsSection,
  settingsSurfaceVariants,
} from "@quieter/app/features/settings/components/settings-layout";
import { describeActionError, toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import { detectMailWebhookProvider } from "@quieter/mail/webhook";
import type { RouterOutputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AnimatePresence,
  domAnimation,
  LazyMotion,
  m,
  useReducedMotion,
} from "motion/react";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";

type Webhook = NonNullable<RouterOutputs["mail"]["listMailWebhooks"]>[number];
type WebhookFields = Webhook["fields"];
type Provider = Webhook["provider"];

const providers = ["slack", "discord"] as const;
const services = {
  discord: {
    help: "https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks",
    name: "Discord",
  },
  slack: {
    help: "https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/",
    name: "Slack",
  },
} as const;

const fieldChoices = [
  ["sender", "Sender"],
  ["subject", "Subject"],
  ["link", "Link"],
  ["body", "Message text"],
  ["attachments", "File names & sizes"],
] as const;

type Editor = { kind: "add" | "edit" | "replace"; provider: Provider };
type Action =
  | { kind: "save"; fields: WebhookFields; provider: Provider; url?: string }
  | { kind: "disconnect" | "test"; provider: Provider };

const ServiceLabel = ({
  provider,
  shortcut = false,
}: {
  provider: Provider | null;
  shortcut?: boolean;
}) => {
  const reducedMotion = useReducedMotion() === true;
  return (
    <AnimatePresence initial={false}>
      {provider && (
        <m.span
          key={provider}
          initial={reducedMotion ? false : { opacity: 0, width: 0 }}
          animate={{ opacity: 1, width: "auto" }}
          exit={{ opacity: 0, width: 0 }}
          transition={{
            duration: reducedMotion ? 0 : appMotionDuration.enter,
            ease: appEaseOut,
          }}
          className="overflow-clip"
        >
          <span
            className={cn("flex w-max items-center gap-2", {
              "pl-1": shortcut,
              "pl-2": !shortcut,
            })}
          >
            {services[provider].name}
            {shortcut && (
              <Icon
                aria-hidden
                className="hidden @md:block"
                icon={CornerDownLeftIcon}
              />
            )}
          </span>
        </m.span>
      )}
    </AnimatePresence>
  );
};

const WebhookPreview = ({
  fields,
  provider,
}: {
  fields: WebhookFields;
  provider: Provider | null;
}) => (
  <div className="pt-3.5">
    <Surface aria-label="Example notification" padding="snug" variant="detail">
      <AnimatePresence initial={false}>
        {fields.sender && (
          <MailLayoutRegion key="sender">
            <Text size="sm">From: Alex Chen &lt;alex@example.com&gt;</Text>
          </MailLayoutRegion>
        )}
        {fields.subject && (
          <MailLayoutRegion key="subject">
            <Text size="sm">Subject: Friday’s agenda</Text>
          </MailLayoutRegion>
        )}
        {fields.attachments && (
          <MailLayoutRegion key="attachments">
            <Text size="sm">Attachments:</Text>
            <Text size="sm">Agenda.pdf (84 KB)</Text>
          </MailLayoutRegion>
        )}
        {fields.body && (
          <MailLayoutRegion key="body">
            <Text size="sm">Here’s the plan for our meeting.</Text>
          </MailLayoutRegion>
        )}
        {fields.link && (
          <MailLayoutRegion key="link">
            <div className="text-body-sm text-primary">
              {provider === "discord"
                ? "https://quieter.email/…"
                : "Open in Quieter"}
            </div>
          </MailLayoutRegion>
        )}
      </AnimatePresence>
    </Surface>
  </div>
);

const WebhookForm = ({
  editor,
  onCancel,
  onSave,
  pending,
  saved,
}: {
  editor: Editor | null;
  onCancel?: () => void;
  onSave: (action: Action) => Promise<void>;
  pending: boolean;
  saved?: Webhook;
}) => {
  const id = useId();
  const urlInput = useRef<HTMLInputElement>(null);
  const [detected, setDetected] = useState<Provider | "invalid" | null>(null);
  const [preview, setPreview] = useState(false);
  const initial = saved?.fields ?? {
    attachments: false,
    body: false,
    link: true,
    sender: true,
    subject: true,
  };
  const [draft, setDraft] = useState<WebhookFields>(initial);
  const fields = { ...draft, link: draft.link || draft.attachments };
  const hasSelection = Object.values(fields).some(Boolean);
  const replacing = editor?.kind === "replace";
  const needsUrl = !saved || replacing || saved.requiresUrl;
  const provider =
    editor?.provider ?? (detected === "invalid" ? null : detected);
  const name = provider && services[provider].name;
  const valid = provider !== null && (!needsUrl || detected === provider);
  const unchanged = fieldChoices.every(([key]) => initial[key] === fields[key]);
  const disabled =
    pending || !valid || !hasSelection || (!needsUrl && unchanged);
  let error;
  if (detected && !valid) {
    error =
      detected !== "invalid" && !saved
        ? `${services[detected].name} is already connected. Use its menu to replace the URL.`
        : `Enter a valid ${name ?? "Slack or Discord"} webhook URL.`;
  }
  let action = replacing ? "Replace URL" : "Save";
  if (editor?.kind === "add") {
    action = `Connect ${services[editor.provider].name}`;
  }
  const hint = [
    "The channel sees the selected details.",
    fields.body && "Message text is shortened to fit.",
    fields.attachments
      ? "File details require the link. Files stay in Quieter."
      : fields.link && "Opening the link requires mailbox access.",
  ]
    .filter(Boolean)
    .join(" ");

  const cancelIfUnchanged = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && !pending && !detected && unchanged) {
      onCancel?.();
    }
  };

  return (
    <form
      className="flex flex-col gap-3.5"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !provider) {
          return;
        }
        const url = urlInput.current?.value.trim();
        if (needsUrl && (!url || detectMailWebhookProvider(url) !== provider)) {
          return;
        }
        void onSave({ fields, kind: "save", provider, url });
      }}
    >
      {needsUrl && (
        <div>
          {saved && (
            <Text className="mb-2" size="caption" tone="muted">
              {saved.requiresUrl
                ? "Another manager connected this channel. Paste its webhook URL to save changes."
                : "Your sharing choices will stay the same. Replacing the URL cancels pending notifications."}
            </Text>
          )}
          <div className="flex items-center gap-2">
            <InputGroup className="flex-1">
              <div className="ml-3 flex shrink-0 items-center">
                {provider ? (
                  <img
                    alt=""
                    className="size-4 object-contain"
                    src={`/${provider}.svg`}
                  />
                ) : (
                  <Icon aria-hidden icon={Link01Icon} size={16} tone="muted" />
                )}
                <Text as="span" className="hidden @md:flex" size="sm">
                  <ServiceLabel provider={provider} />
                </Text>
              </div>
              <Input
                aria-invalid={Boolean(error)}
                aria-label={`${name ?? "Slack or Discord"} webhook URL`}
                autoComplete="off"
                chrome="attached"
                disabled={pending}
                inputMode="url"
                onKeyDown={cancelIfUnchanged}
                onChange={(event) => {
                  const value = event.currentTarget.value.trim();
                  setDetected(
                    value
                      ? (detectMailWebhookProvider(value) ?? "invalid")
                      : null
                  );
                }}
                placeholder={
                  editor ? "Paste webhook URL" : "Paste Slack or Discord URL"
                }
                ref={urlInput}
                required
                spellCheck={false}
                type="password"
              />
            </InputGroup>
            {!editor && (
              <Button disabled={disabled} pending={pending} type="submit">
                <span className="flex items-center">
                  Connect
                  <ServiceLabel provider={provider} shortcut />
                </span>
              </Button>
            )}
          </div>
          <AnimatePresence initial={false}>
            {error && (
              <MailLayoutRegion key={error}>
                <Text
                  className="mt-2"
                  role="alert"
                  size="caption"
                  tone="destructive"
                >
                  {error}
                </Text>
              </MailLayoutRegion>
            )}
          </AnimatePresence>
          <span aria-live="polite" className="sr-only">
            {detected && valid ? `${name} webhook detected` : ""}
          </span>
        </div>
      )}
      {!replacing && (
        <>
          <div className="flex flex-wrap items-center gap-3 @max-sm:gap-x-2">
            {fieldChoices.map(([key, label]) => (
              <label
                key={key}
                htmlFor={`${id}-${key}`}
                className={cn("flex items-center gap-1.5", {
                  "@max-xl:order-last": key === "body" || key === "attachments",
                })}
              >
                <Checkbox
                  id={`${id}-${key}`}
                  checked={fields[key]}
                  onKeyDown={cancelIfUnchanged}
                  disabled={pending || (key === "link" && draft.attachments)}
                  onCheckedChange={(checked) => {
                    setDraft({ ...draft, [key]: checked });
                  }}
                >
                  <CheckboxIndicator />
                </Checkbox>
                <Text as="span" size="sm">
                  {label}
                </Text>
              </label>
            ))}
            <Button
              aria-expanded={preview && hasSelection}
              onKeyDown={cancelIfUnchanged}
              className="ml-auto"
              disabled={!hasSelection}
              onClick={() => {
                setPreview(!preview);
              }}
              size="xs"
              variant="ghost"
            >
              <Icon aria-hidden icon={ViewIcon} /> Preview
              <Icon
                aria-hidden
                className={cn("hidden @xl:block", {
                  "rotate-180": preview && hasSelection,
                })}
                icon={ArrowDown01Icon}
              />
            </Button>
          </div>
          <div>
            <AnimatePresence initial={false}>
              <MailLayoutRegion key={hasSelection ? hint : "empty"}>
                {hasSelection ? (
                  <Text size="caption" tone="muted">
                    {hint}
                  </Text>
                ) : (
                  <Text role="alert" size="sm" tone="destructive">
                    Select at least one detail.
                  </Text>
                )}
              </MailLayoutRegion>
              {preview && hasSelection && (
                <MailLayoutRegion key="preview">
                  <WebhookPreview fields={fields} provider={provider} />
                </MailLayoutRegion>
              )}
            </AnimatePresence>
          </div>
        </>
      )}
      {editor && (
        <ActionFooter>
          <Button disabled={pending} onClick={onCancel} variant="secondary">
            Cancel
          </Button>
          <Button disabled={disabled} pending={pending} type="submit">
            {action}
          </Button>
        </ActionFooter>
      )}
    </form>
  );
};

const WebhookRow = ({
  active,
  blocked,
  onAction,
  onOpen,
  provider,
  saved,
  testing,
}: {
  active: boolean;
  blocked: boolean;
  onAction: (action: Action) => void;
  onOpen: (editor: Editor) => void;
  provider: Provider;
  saved?: Webhook;
  testing: boolean;
}) => {
  const { name } = services[provider];
  const selected = fieldChoices.filter(([key]) => saved?.fields[key] === true);
  const countLabel =
    selected.length === 1 ? "1 detail" : `${selected.length} details`;
  const summary = selected
    .map(([, label], index) => (index === 0 ? label : label.toLowerCase()))
    .join(", ");
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <img
          alt=""
          className="size-5 object-contain"
          src={`/${provider}.svg`}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start @md:flex-row @md:items-center">
          <Text className="@md:w-20" size="sm" weight="medium">
            {name}
          </Text>
          {saved && (
            <Button
              aria-expanded={active}
              aria-label={`Edit ${name} notifications, ${summary}`}
              className="max-w-full"
              data-action={`edit-${provider}`}
              disabled={blocked}
              onClick={() => {
                onOpen({ kind: "edit", provider });
              }}
              size="text"
              variant="ghost"
            >
              <span className="hidden truncate @xl:block">{summary}</span>
              <span className="truncate @xl:hidden">{countLabel}</span>
              <Icon
                aria-hidden
                className={cn({ "rotate-180": active })}
                icon={ArrowDown01Icon}
                size={14}
              />
            </Button>
          )}
        </div>
        {saved ? (
          <>
            <Button
              aria-label={`Send test to ${name}`}
              data-action={`test-${provider}`}
              disabled={blocked}
              onClick={() => {
                onAction({ kind: "test", provider });
              }}
              pending={testing}
              size="sm"
              variant="secondary"
            >
              Send test
            </Button>
            <DropdownMenu>
              <IconButtonTooltip label={`${name} options`}>
                <DropdownMenuTrigger
                  render={
                    <Button
                      aria-label={`${name} options`}
                      data-action={`options-${provider}`}
                      disabled={blocked}
                      size="icon-sm"
                      variant="secondary"
                    />
                  }
                >
                  <Icon aria-hidden icon={MoreHorizontalIcon} />
                </DropdownMenuTrigger>
              </IconButtonTooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    onOpen({ kind: "replace", provider });
                  }}
                >
                  Replace URL
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    onAction({ kind: "disconnect", provider });
                  }}
                  tone="destructive"
                >
                  Disconnect
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : (
          <Button
            data-action={`add-${provider}`}
            disabled={blocked}
            onClick={() => {
              onOpen({ kind: "add", provider });
            }}
            size="sm"
            variant="secondary"
          >
            Add {name} <Icon aria-hidden icon={Add01Icon} />
          </Button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {saved?.failed === true && (
          <MailLayoutRegion>
            <Text className="mt-2" size="caption" tone="destructive">
              Delivery failed. Send a test or replace the webhook URL.
            </Text>
          </MailLayoutRegion>
        )}
      </AnimatePresence>
    </>
  );
};

const WebhookItem = ({ children }: { children: ReactNode }) => (
  <MailLayoutRegion>
    <div className="px-1 py-1.5">{children}</div>
  </MailLayoutRegion>
);

export const MailboxWebhookSettings = ({
  mailboxId,
}: {
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const group = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<(Editor & { key: string }) | null>(null);
  const [disconnect, setDisconnect] = useState<Provider | null>(null);
  const [pending, setPending] = useState<Pick<
    Action,
    "kind" | "provider"
  > | null>(null);
  const options = orpc.mail.listMailWebhooks.queryOptions({
    input: { mailboxId },
  });
  const { data: webhooks, isError, isPending, refetch } = useQuery(options);

  if (isPending || webhooks === null) {
    return null;
  }

  const focusAction = (action?: string) => {
    requestAnimationFrame(() => {
      const selector = action
        ? `[data-action="${action}"]`
        : 'form :is(input[type="password"], [role="checkbox"])';
      const target =
        group.current?.querySelector<HTMLElement>(
          `${selector}:not([inert] *)`
        ) ??
        group.current?.querySelector<HTMLInputElement>(
          'input[type="password"]:not([inert] *)'
        );
      target?.focus({ preventScroll: true });
    });
  };

  const runAction = async (action: Action) => {
    const { provider, kind } = action;
    const { name } = services[provider];
    setPending({ kind, provider });
    try {
      if (action.kind === "test") {
        const { simulated } = await rpc.mail.testMailWebhook({
          mailboxId,
          provider,
        });
        toast.success(
          simulated ? "Test simulated locally." : `Test sent to ${name}.`
        );
      } else {
        // Keep webhook URLs out of mutation variables and the mutation cache.
        await rpc.mail.setMailWebhook({
          mailboxId,
          provider,
          ...(action.kind === "save"
            ? { fields: action.fields, url: action.url }
            : { url: null }),
        });
        toast.success(
          kind === "disconnect"
            ? `${name} disconnected.`
            : `${name} notifications saved.`
        );
      }
    } catch (error) {
      toastError(
        describeActionError(error).expected
          ? error
          : new Error(`Could not ${kind} mail webhook.`),
        { boundary: "mailbox-settings" }
      );
      return;
    } finally {
      await queryClient.invalidateQueries({ queryKey: options.queryKey });
      setPending(null);
    }
    setEditor(null);
    setDisconnect(null);
    if (kind === "disconnect") {
      focusAction(`add-${provider}`);
    } else if (editor?.kind === "edit" || editor?.kind === "replace") {
      focusAction(`${editor.kind === "edit" ? "edit" : "options"}-${provider}`);
    } else {
      focusAction(`test-${provider}`);
    }
  };

  const items: ReactNode[] = [];
  if (webhooks?.length === 0) {
    items.push(
      <WebhookItem key="setup">
        <WebhookForm
          editor={null}
          onSave={runAction}
          pending={pending !== null}
        />
      </WebhookItem>
    );
  } else if (webhooks) {
    const rows = providers
      .map((provider) => ({
        provider,
        saved: webhooks.find((hook) => hook.provider === provider),
      }))
      .toSorted((a, b) => Number(!!b.saved) - Number(!!a.saved));
    for (const { provider, saved } of rows) {
      const active = editor?.provider === provider;
      if (saved || !active) {
        items.push(
          <WebhookItem key={saved ? provider : `add-${provider}`}>
            <WebhookRow
              active={active}
              blocked={!!editor || !!pending}
              onAction={(action) => {
                if (action.kind === "disconnect") {
                  setDisconnect(provider);
                } else {
                  void runAction(action);
                }
              }}
              onOpen={(next) => {
                setEditor({ ...next, key: crypto.randomUUID() });
                focusAction();
              }}
              provider={provider}
              saved={saved}
              testing={
                pending?.provider === provider && pending.kind === "test"
              }
            />
          </WebhookItem>
        );
      }
      if (active) {
        items.push(
          <WebhookItem key={editor.key}>
            <WebhookForm
              editor={editor}
              onCancel={() => {
                setEditor(null);
                focusAction(
                  `${editor.kind === "replace" ? "options" : editor.kind}-${provider}`
                );
              }}
              onSave={runAction}
              pending={pending !== null}
              saved={saved}
            />
          </WebhookItem>
        );
      }
    }
  }

  return (
    <SettingsSection
      anchor="new-mail-notifications"
      title="New mail notifications"
      action={
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="text" variant="ghost" />}>
            Get a webhook <Icon aria-hidden icon={ArrowDown01Icon} size={14} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {providers.map((provider) => (
              <DropdownMenuItem
                key={provider}
                render={
                  <a
                    aria-label={`${services[provider].name} instructions`}
                    href={services[provider].help}
                    rel="noreferrer"
                    target="_blank"
                  />
                }
              >
                <img
                  alt=""
                  className="size-4 object-contain"
                  src={`/${provider}.svg`}
                />
                {services[provider].name} instructions
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {isError ? (
        <SettingsErrorState
          message="Could not load notification settings."
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <SettingsCard>
          <div
            className={settingsSurfaceVariants({ variant: "padding" })}
            ref={group}
          >
            <LazyMotion features={domAnimation}>
              <div className="-mx-1 -my-1.5">
                <AnimatePresence initial={false}>{items}</AnimatePresence>
              </div>
            </LazyMotion>
          </div>
        </SettingsCard>
      )}
      {disconnect && (
        <AlertDialog
          open
          onOpenChange={(open, details) => {
            if (pending) {
              details.cancel();
              return;
            }
            if (!open) {
              setDisconnect(null);
              focusAction(`options-${disconnect}`);
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Disconnect {services[disconnect].name}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Quieter will stop posting new mail from this mailbox to{" "}
                {services[disconnect].name}. Existing posts will stay in the
                channel.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCloseButton disabled={pending !== null}>
                Cancel
              </AlertDialogCloseButton>
              <Button
                onClick={() => {
                  void runAction({ kind: "disconnect", provider: disconnect });
                }}
                pending={pending !== null}
                variant="destructive"
              >
                Disconnect
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </SettingsSection>
  );
};
