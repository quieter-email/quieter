"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  CornerDownLeftIcon,
  Link01Icon,
  MoreHorizontalIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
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
import { useId, useRef, useState } from "react";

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
  if (!saved) {
    action = name ? `Connect ${name}` : "Connect";
  }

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
        <div className="flex flex-col gap-2">
          {saved && (
            <Text size="caption" tone="muted">
              {saved.requiresUrl
                ? "Another manager connected this channel. Paste its webhook URL to save changes."
                : "Your sharing choices will stay the same. Replacing the URL cancels pending notifications."}
            </Text>
          )}
          <div className="flex items-center gap-2">
            <InputGroup className="flex-1">
              <div className="ml-3 flex shrink-0 items-center gap-2">
                {provider ? (
                  <>
                    <img
                      alt=""
                      className="size-4 object-contain"
                      src={`/${provider}.svg`}
                    />
                    <Text as="span" className="hidden @md:inline" size="sm">
                      {name}
                    </Text>
                  </>
                ) : (
                  <Icon aria-hidden icon={Link01Icon} size={15} tone="muted" />
                )}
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
                {action}
                {provider && (
                  <Icon
                    aria-hidden
                    className="hidden @md:block"
                    icon={CornerDownLeftIcon}
                  />
                )}
              </Button>
            )}
          </div>
          {error && (
            <Text role="alert" size="caption" tone="destructive">
              {error}
            </Text>
          )}
          <span aria-live="polite" className="sr-only">
            {detected && valid ? `${name} webhook detected` : ""}
          </span>
        </div>
      )}
      {!replacing && (
        <>
          <div className="flex flex-wrap items-center gap-3">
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
              aria-expanded={preview}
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
                className="hidden @xl:block"
                icon={preview ? ArrowUp01Icon : ArrowDown01Icon}
              />
            </Button>
          </div>
          {hasSelection ? (
            <Text size="caption" tone="muted">
              The channel sees the selected details.{" "}
              {fields.body && "Message text is shortened to fit. "}
              {fields.attachments
                ? "File details require the link. Files stay in Quieter."
                : fields.link && "Opening the link requires mailbox access."}
            </Text>
          ) : (
            <Text role="alert" size="sm" tone="destructive">
              Select at least one detail.
            </Text>
          )}
          {preview && hasSelection && (
            <Surface
              aria-label="Example notification"
              padding="snug"
              variant="detail"
            >
              {fields.sender && (
                <Text size="sm">From: Alex Chen &lt;alex@example.com&gt;</Text>
              )}
              {fields.subject && (
                <Text size="sm">Subject: Friday’s agenda</Text>
              )}
              {fields.attachments && (
                <>
                  <Text size="sm">Attachments:</Text>
                  <Text size="sm">Agenda.pdf (84 KB)</Text>
                </>
              )}
              {fields.body && (
                <Text size="sm">Here’s the plan for our meeting.</Text>
              )}
              {fields.link && (
                <div className="text-body-sm text-primary">
                  {provider === "discord"
                    ? "https://quieter.email/…"
                    : "Open in Quieter"}
                </div>
              )}
            </Surface>
          )}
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
    <div className="flex flex-wrap items-center gap-2">
      <img alt="" className="size-5 object-contain" src={`/${provider}.svg`} />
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
            <span className="hidden truncate @xl:block">
              {active ? "Editing" : summary}
            </span>
            <span className="truncate @xl:hidden">
              {active ? "Editing" : countLabel}
            </span>
            <Icon
              aria-hidden
              icon={active ? ArrowUp01Icon : ArrowDown01Icon}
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
          {saved.failed && (
            <Text className="w-full" size="caption" tone="destructive">
              Delivery failed. Send a test or replace the webhook URL.
            </Text>
          )}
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
  );
};

export const MailboxWebhookSettings = ({
  mailboxId,
}: {
  mailboxId: string;
}) => {
  const queryClient = useQueryClient();
  const group = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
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

  const focusAction = (action: string) => {
    requestAnimationFrame(() => {
      const target =
        group.current?.querySelector<HTMLElement>(
          `[data-action="${action}"]`
        ) ?? group.current?.querySelector("input");
      target?.focus();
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

  return (
    <SettingsSection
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
            className={settingsSurfaceVariants({ variant: "body" })}
            ref={group}
          >
            {webhooks.length === 0 ? (
              <WebhookForm
                editor={null}
                onSave={runAction}
                pending={pending !== null}
              />
            ) : (
              providers
                .map((provider) => ({
                  provider,
                  saved: webhooks.find((hook) => hook.provider === provider),
                }))
                .toSorted((a, b) => Number(!!b.saved) - Number(!!a.saved))
                .map(({ provider, saved }) => {
                  const active = editor?.provider === provider;
                  return (
                    <div key={provider} className="space-y-3">
                      {(!active || saved) && (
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
                            setEditor(next);
                            requestAnimationFrame(() =>
                              group.current
                                ?.querySelector<HTMLElement>(
                                  'form input[type="password"], form [role="checkbox"]'
                                )
                                ?.focus()
                            );
                          }}
                          provider={provider}
                          saved={saved}
                          testing={
                            pending?.provider === provider &&
                            pending.kind === "test"
                          }
                        />
                      )}
                      {active && (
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
                      )}
                    </div>
                  );
                })
            )}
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
