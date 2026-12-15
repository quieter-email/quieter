"use client";

import {
  SettingsCard,
  SettingsErrorState,
  SettingsInsetRows,
  SettingsRow,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { describeActionError, toastError } from "@quieter/app/lib/error-toast";
import { orpc, rpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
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
import {
  Dialog,
  DialogBody,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@quieter/ui/dialog";
import { Field, FieldLabel } from "@quieter/ui/field";
import { Input } from "@quieter/ui/input";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

type Webhook = NonNullable<RouterOutputs["mail"]["listMailWebhooks"]>[number];
type WebhookFields = Webhook["fields"];

const destinations = [
  {
    help: "https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/",
    name: "Slack",
    provider: "slack",
  },
  {
    help: "https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks",
    name: "Discord",
    provider: "discord",
  },
] as const;

const fieldChoices = [
  ["sender", "Sender"],
  ["subject", "Subject"],
  ["link", "Link to the message in Quieter"],
  ["body", "Message text (shortened to fit)"],
  ["attachments", "Attachment names and sizes (no files)"],
] as const;

type WebhookAction =
  | { kind: "save"; fields: WebhookFields; url?: string }
  | { kind: "disconnect" }
  | { kind: "test" };

const WebhookForm = ({
  destination,
  onAction,
  pending,
  saved,
}: {
  destination: (typeof destinations)[number];
  onAction: (action: WebhookAction) => void;
  pending: WebhookAction["kind"] | null;
  saved: Webhook | undefined;
}) => {
  const id = useId();
  const urlInput = useRef<HTMLInputElement>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [draft, setDraft] = useState<WebhookFields>(
    saved?.fields ?? {
      attachments: false,
      body: false,
      link: true,
      sender: true,
      subject: true,
    }
  );
  const fields = { ...draft, link: draft.link || draft.attachments };
  const hasSelection = Object.values(fields).some(Boolean);
  const { name, help } = destination;

  return (
    <form
      className="flex max-h-[90dvh] flex-col"
      method="post"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending !== null || !hasSelection) {
          return;
        }
        const url = urlInput.current?.value.trim();
        onAction({ fields, kind: "save", ...(url ? { url } : {}) });
      }}
    >
      <DialogHeader>
        <DialogTitle>{name} notifications</DialogTitle>
        <DialogDescription>
          Everyone in the channel can see the details you select for each new
          email. Only people with mailbox access can open the message in
          Quieter.
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="overflow-y-auto" spacing="4">
        <Field>
          <FieldLabel htmlFor={id}>Webhook URL</FieldLabel>
          <Input
            autoComplete="off"
            disabled={pending !== null}
            id={id}
            inputMode="url"
            pattern=".*\S.*"
            placeholder={
              saved && !saved.requiresUrl
                ? "Paste a URL to replace the saved webhook"
                : "Paste your webhook URL"
            }
            ref={urlInput}
            required={!saved || saved.requiresUrl}
            spellCheck={false}
            type="password"
          />
          {saved?.requiresUrl === true && (
            <Text size="caption" tone="muted">
              Another manager connected this channel. Paste the webhook URL to
              save changes.
            </Text>
          )}
          <a
            className="w-fit text-caption text-primary underline"
            href={help}
            rel="noreferrer"
            target="_blank"
          >
            How to create a {name} webhook
          </a>
        </Field>
        <div className="space-y-2">
          {fieldChoices.map(([key, label]) => (
            <label
              key={key}
              htmlFor={`${id}-${key}`}
              className="flex items-center gap-2"
            >
              <Checkbox
                id={`${id}-${key}`}
                checked={fields[key]}
                disabled={
                  pending !== null || (key === "link" && draft.attachments)
                }
                onCheckedChange={(checked) => {
                  setDraft({ ...draft, [key]: checked });
                }}
              >
                <CheckboxIndicator />
              </Checkbox>
              <Text as="span" size="sm">
                {label}
                {key === "link" && draft.attachments
                  ? " (required for attachments)"
                  : null}
              </Text>
            </label>
          ))}
        </div>
        {hasSelection ? (
          <Surface padding="snug">
            <Text size="caption" tone="muted">
              Example notification
            </Text>
            {fields.sender && (
              <Text size="sm">From: Alex Chen &lt;alex@example.com&gt;</Text>
            )}
            {fields.subject && <Text size="sm">Subject: Friday’s agenda</Text>}
            {fields.attachments && (
              <>
                <Text size="sm">Attachments:</Text>
                <Text size="sm">Agenda.pdf (84 KB)</Text>
              </>
            )}
            {fields.body && (
              <Text size="sm">Here’s the plan for our meeting.</Text>
            )}
            {fields.link && <Text size="sm">Open in Quieter</Text>}
          </Surface>
        ) : (
          <Text role="alert" size="sm" tone="destructive">
            Select at least one detail.
          </Text>
        )}
      </DialogBody>
      <DialogFooter>
        <DialogCloseButton disabled={pending !== null}>
          Cancel
        </DialogCloseButton>
        {saved && (
          <Button
            disabled={pending !== null}
            onClick={() => {
              setConfirmDisconnect(true);
            }}
            variant="destructive"
          >
            Disconnect
          </Button>
        )}
        <Button
          disabled={!hasSelection || pending !== null}
          pending={pending === "save"}
          type="submit"
        >
          {saved ? "Save" : "Connect"}
        </Button>
      </DialogFooter>
      <AlertDialog
        open={confirmDisconnect}
        onOpenChange={(open, details) => {
          if (pending !== null) {
            details.cancel();
            return;
          }
          setConfirmDisconnect(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Quieter will stop posting new mail from this mailbox to {name}.
              Existing posts will stay in the channel.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={pending !== null}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              onClick={() => {
                onAction({ kind: "disconnect" });
              }}
              pending={pending === "disconnect"}
              variant="destructive"
            >
              Disconnect
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
};

const WebhookRow = ({
  destination,
  mailboxId,
  saved,
}: {
  destination: (typeof destinations)[number];
  mailboxId: string;
  saved: Webhook | undefined;
}) => {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<WebhookAction["kind"] | null>(null);
  const { name, provider } = destination;

  const runAction = async (action: WebhookAction) => {
    setPending(action.kind);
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
          ...(action.kind === "disconnect"
            ? { url: null }
            : { fields: action.fields, url: action.url }),
        });
        toast.success(
          action.kind === "disconnect"
            ? `${name} disconnected.`
            : `${name} notifications saved.`
        );
      }
    } catch (error) {
      // Transport failures can carry request details. Report only the operation.
      toastError(
        describeActionError(error).expected
          ? error
          : new Error(`Could not ${action.kind} mail webhook.`),
        { boundary: "mailbox-settings" }
      );
      return;
    } finally {
      await queryClient.invalidateQueries({
        queryKey: orpc.mail.listMailWebhooks.queryKey({ input: { mailboxId } }),
      });
      setPending(null);
    }
    setOpen(false);
  };

  let status = "Not connected";
  if (saved) {
    status = saved.failed
      ? "Delivery failed. Reconnect the webhook or send a test."
      : "Connected";
  }

  return (
    <SettingsRow
      title={name}
      action={
        <div className="flex items-center gap-2">
          {saved && (
            <Button
              aria-label={`Send test to ${name}`}
              disabled={pending !== null}
              onClick={() => {
                void runAction({ kind: "test" });
              }}
              pending={pending === "test"}
              size="sm"
              variant="secondary"
            >
              Send test
            </Button>
          )}
          <Dialog
            open={open}
            onOpenChange={(nextOpen, details) => {
              if (pending !== null) {
                details.cancel();
                return;
              }
              setOpen(nextOpen);
            }}
          >
            <DialogTrigger
              render={
                <Button
                  aria-label={
                    saved ? `Edit ${name} notifications` : `Connect ${name}`
                  }
                  disabled={pending !== null}
                  size="sm"
                  variant="secondary"
                />
              }
            >
              {saved ? "Edit" : "Connect"}
            </DialogTrigger>
            <DialogContent>
              <WebhookForm
                destination={destination}
                onAction={(action) => {
                  void runAction(action);
                }}
                pending={pending}
                saved={saved}
              />
            </DialogContent>
          </Dialog>
        </div>
      }
    >
      {status}
    </SettingsRow>
  );
};

export const MailboxWebhookSettings = ({
  mailboxId,
}: {
  mailboxId: string;
}) => {
  const {
    data: webhooks,
    isError,
    isPending,
    refetch,
  } = useQuery(
    orpc.mail.listMailWebhooks.queryOptions({ input: { mailboxId } })
  );
  if (isPending || webhooks === null) {
    return null;
  }

  return (
    <SettingsSection title="New mail notifications">
      {isError ? (
        <SettingsErrorState
          message="Could not load notification settings."
          onRetry={() => {
            void refetch();
          }}
        />
      ) : (
        <SettingsCard>
          <SettingsInsetRows className="my-2.5" density="compact">
            {destinations.map((destination) => (
              <WebhookRow
                destination={destination}
                key={destination.provider}
                mailboxId={mailboxId}
                saved={webhooks.find(
                  (hook) => hook.provider === destination.provider
                )}
              />
            ))}
          </SettingsInsetRows>
        </SettingsCard>
      )}
    </SettingsSection>
  );
};
