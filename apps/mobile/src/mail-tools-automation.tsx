import type {
  ManagedMailboxRuleAction,
  ManagedMailboxRuleDefinition,
} from "@quieter/mail/mailbox-organization";
import {
  parseStructuredSearchQuery,
  serializeStructuredSearchState,
  structuredMailSearchSchema,
} from "@quieter/mail/search";
import type { RouterOutputs } from "@quieter/orpc-client";
import { Action, Switch } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { randomUUID } from "expo-crypto";
import { useRef, useState } from "react";
import { Alert, Linking } from "react-native";

import { ToolEditor, ToolField, ToolStatus } from "./mail-tools-editor";
import type { ToolProps } from "./mail-tools-editor";
import { mailErrorMessage } from "./reader-error";
import { mobileAPIOrigin } from "./session";
import {
  SettingsGroup,
  SettingsRow,
  SettingsText,
} from "./settings-components";

type Rule = RouterOutputs["mail"]["listManagedRules"][number];
type Automation = RouterOutputs["mailAgent"]["list"]["actions"][number];
type RuleProps = ToolProps & { labels: { id: string; name: string }[] };

const AdvancedEditor = ({
  mailboxId,
  view,
}: {
  mailboxId: string;
  view: "rules" | "actions";
}) => {
  const open = async () => {
    const url = new URL("/", mobileAPIOrigin);
    url.searchParams.set("mailboxId", mailboxId);
    url.searchParams.set("mailbox", "inbox");
    url.searchParams.set("view", view);
    try {
      await Linking.openURL(url.href);
    } catch {
      Alert.alert("Couldn’t open Quieter", "Please try again.");
    }
  };
  return (
    <SettingsRow
      label={
        view === "rules"
          ? "Advanced rules on the web"
          : "Review actions on the web"
      }
      external
      onPress={() => void open()}
    />
  );
};

export const Rules = ({
  client,
  mailbox,
  labels,
  startCreating,
}: RuleProps & { startCreating: boolean }) => {
  const mailboxId = mailbox.id;
  const [creating, setCreating] = useState(startCreating);
  const query = useQuery(
    client.orpc.mail.listManagedRules.queryOptions({ input: { mailboxId } })
  );
  const toggle = useMutation({
    ...client.orpc.mail.setManagedRuleEnabled.mutationOptions(),
    mutationKey: ["mail", mailboxId, "toggle-rule"],
    networkMode: "always",
    onError: (error) => {
      Alert.alert("Couldn’t update rule", mailErrorMessage(error));
    },
    onSettled: async () => {
      await query.refetch();
    },
  });
  const effect = (action: ManagedMailboxRuleAction) => {
    switch (action.kind) {
      case "set-labels": {
        const names = (ids: string[]) =>
          ids
            .map(
              (id) =>
                labels.find((label) => label.id === id)?.name ?? "Unknown label"
            )
            .join(", ");
        return [
          action.addIds.length ? `Add ${names(action.addIds)}` : "",
          action.removeIds.length ? `Remove ${names(action.removeIds)}` : "",
        ]
          .filter(Boolean)
          .join(", ");
      }
      case "forward": {
        return `Forward to ${action.recipients.join(", ")}${action.includeAttachments ? " with attachments" : ""}`;
      }
      case "move": {
        return `Move to ${action.destination}`;
      }
      case "set-read": {
        return action.read ? "Mark read" : "Mark unread";
      }
      case "stop-processing": {
        return "Skip later rules";
      }
      default: {
        return "Unknown action";
      }
    }
  };
  const change = (rule: Rule, enabled: boolean) => {
    const update = () => {
      toggle.mutate({
        enabled,
        expectedRevision: rule.revision,
        mailboxId,
        ruleId: rule.id,
      });
    };
    if (enabled) {
      Alert.alert(`Enable ${rule.name}?`, rule.actions.map(effect).join("\n"), [
        { style: "cancel", text: "Cancel" },
        { onPress: update, text: "Enable" },
      ]);
    } else {
      update();
    }
  };
  return (
    <SettingsGroup navigation>
      <SettingsRow
        icon="Plus"
        label="New rule"
        onPress={() => {
          setCreating(true);
        }}
      />
      <ToolStatus
        query={query}
        empty={(query.data?.length ?? 0) > 0 ? undefined : "No rules yet"}
      />
      {query.data?.map((rule) => {
        const parsed = structuredMailSearchSchema.safeParse(rule.search);
        const criteria =
          parsed.success && !rule.conditionGroups.length
            ? serializeStructuredSearchState(parsed.data)
            : "Advanced conditions";
        return (
          <SettingsRow
            key={rule.id}
            label={rule.name}
            subtitle={[criteria, ...rule.actions.map(effect)].join("\n")}
            end={
              <Switch
                accessibilityLabel={rule.name}
                disabled={toggle.isPending}
                value={rule.enabled}
                onValueChange={(enabled) => {
                  change(rule, enabled);
                }}
              />
            }
          />
        );
      })}
      <AdvancedEditor mailboxId={mailboxId} view="rules" />
      {creating && (
        <NewRule
          client={client}
          mailbox={mailbox}
          labels={labels}
          close={() => {
            setCreating(false);
          }}
        />
      )}
    </SettingsGroup>
  );
};

const NewRule = ({
  client,
  mailbox,
  labels,
  close,
}: RuleProps & { close: () => void }) => {
  const mailboxId = mailbox.id;
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [labelsToAdd, setLabelsToAdd] = useState<string[]>([]);
  const [markRead, setMarkRead] = useState(false);
  const definition: ManagedMailboxRuleDefinition = {
    actions: [
      ...(labelsToAdd.length
        ? [{ addIds: labelsToAdd, kind: "set-labels" as const, removeIds: [] }]
        : []),
      ...(markRead ? [{ kind: "set-read" as const, read: true }] : []),
    ],
    enabled: true,
    labelIds: labelsToAdd,
    matchMode: "all",
    name,
    search: parseStructuredSearchQuery(query),
  };
  const preview = useMutation({
    ...client.orpc.mail.previewManagedRule.mutationOptions(),
    mutationKey: ["mail", mailboxId, "preview-rule"],
    networkMode: "always",
  });
  const create = useMutation({
    ...client.orpc.mail.createManagedRule.mutationOptions(),
    mutationKey: ["mail", mailboxId, "create-rule"],
    networkMode: "always",
    onSettled: async () => {
      await client.queryClient.invalidateQueries({
        queryKey: client.orpc.mail.listManagedRules.queryKey({
          input: { mailboxId },
        }),
      });
    },
    onSuccess: close,
  });
  const valid =
    !!name.trim() && !!query.trim() && (markRead || labelsToAdd.length > 0);
  const busy = create.isPending || preview.isPending;
  const reviewed =
    preview.data !== undefined &&
    JSON.stringify(preview.variables?.definition) ===
      JSON.stringify(definition);
  const save = () => {
    if (reviewed) {
      create.mutate({ definition, mailboxId });
    } else {
      preview.mutate({ definition, mailboxId });
    }
  };
  return (
    <ToolEditor
      title="New rule"
      close={close}
      busy={busy}
      error={create.error ?? preview.error}
      action={reviewed ? "Create rule" : "Preview"}
      save={valid ? save : null}
      dirty={!!name || !!query || !!labelsToAdd.length || markRead}
    >
      {reviewed && (
        <SettingsGroup title="Preview">
          <SettingsText>
            {preview.data.count} matching{" "}
            {preview.data.count === 1 ? "message" : "messages"}. This rule will
            apply only to new mail.
          </SettingsText>
          {preview.data.samples.map((sample) => (
            <SettingsRow
              key={sample.id}
              label={sample.subject || "(No subject)"}
              subtitle={sample.from}
            />
          ))}
        </SettingsGroup>
      )}
      <ToolField
        label="Rule name"
        value={name}
        onChange={setName}
        limit={100}
        disabled={busy}
      />
      <ToolField
        label="Mail search"
        value={query}
        onChange={setQuery}
        limit={4000}
        disabled={busy}
      />
      <SettingsText muted>
        Match all terms, for example from:studio@example.com subject:invoice
      </SettingsText>
      <SettingsRow
        label="Mark as read"
        end={
          <Switch
            accessibilityLabel="Mark as read"
            disabled={busy}
            value={markRead}
            onValueChange={setMarkRead}
          />
        }
      />
      {labels.length > 0 && <SettingsText muted>Add labels</SettingsText>}
      {labels.map((label) => (
        <SettingsRow
          key={label.id}
          disabled={busy}
          label={label.name}
          checked={labelsToAdd.includes(label.id)}
          onPress={() => {
            setLabelsToAdd((current) =>
              current.includes(label.id)
                ? current.filter((id) => id !== label.id)
                : [...current, label.id]
            );
          }}
        />
      ))}
    </ToolEditor>
  );
};

export const Actions = ({
  client,
  mailbox,
  openThread,
}: ToolProps & { openThread: (threadId: string) => void }) => {
  const mailboxId = mailbox.id;
  const [editing, setEditing] = useState<Automation | "new">();
  const query = useQuery({
    ...client.orpc.mailAgent.list.queryOptions({ input: { mailboxId } }),
    refetchInterval: ({ state }) =>
      state.data?.actions.some(
        (item) =>
          item.titlePending ||
          item.status?.status === "running" ||
          item.status?.status === "queued"
      ) === true
        ? 5000
        : false,
  });
  const history = useQuery({
    ...client.orpc.mailAgent.history.queryOptions({ input: { mailboxId } }),
    refetchInterval: ({ state }) =>
      state.data?.some(
        (item) => item.status === "queued" || item.status === "running"
      ) === true
        ? 5000
        : false,
  });
  const canEdit = query.data?.canManage === true;
  return (
    <>
      <SettingsGroup navigation>
        {canEdit && (
          <SettingsRow
            icon="Plus"
            label="New action"
            onPress={() => {
              setEditing("new");
            }}
          />
        )}
        <ToolStatus
          query={query}
          empty={
            (query.data?.actions.length ?? 0) > 0 ? undefined : "No actions yet"
          }
        />
        {query.data?.actions.map((action) => (
          <SettingsRow
            key={action.id}
            label={action.title || action.instruction}
            value={action.enabled ? "On" : "Paused"}
            onPress={
              canEdit
                ? () => {
                    setEditing(action);
                  }
                : undefined
            }
          />
        ))}
        <AdvancedEditor mailboxId={mailboxId} view="actions" />
      </SettingsGroup>
      <SettingsGroup title="Recent activity" navigation>
        <ToolStatus
          query={history}
          empty={
            (history.data?.length ?? 0) > 0 ? undefined : "No recent activity"
          }
        />
        {history.data?.map((run) => (
          <SettingsRow
            key={run.id}
            label={run.actionTitle || "Mail action"}
            subtitle={`${run.createdAt.toLocaleString()}\n${run.status.replaceAll("_", " ")}`}
            onPress={() => {
              openThread(run.threadId);
            }}
          />
        ))}
      </SettingsGroup>
      {editing !== undefined && canEdit && (
        <ActionEditor
          client={client}
          mailbox={mailbox}
          action={editing === "new" ? undefined : editing}
          close={() => {
            setEditing(undefined);
          }}
        />
      )}
    </>
  );
};

const ActionEditor = ({
  client,
  mailbox,
  action,
  close,
}: ToolProps & { action?: Automation; close: () => void }) => {
  const [instruction, setInstruction] = useState(action?.instruction ?? "");
  const [enabled, setEnabled] = useState(action?.enabled ?? true);
  const pending = useRef<{ instruction: string; requestId: string } | null>(
    null
  );
  const mailboxId = mailbox.id;
  const reviewed = action?.kind === "reviewed";
  const changed =
    !action || action.enabled !== enabled || action.instruction !== instruction;
  const mutation = useMutation({
    mutationFn: async (operation: "retry" | "save") => {
      if (!action) {
        if (pending.current?.instruction !== instruction) {
          pending.current = { instruction, requestId: randomUUID() };
        }
        await client.rpc.mailAgent.create({
          instruction,
          mailboxId,
          requestId: pending.current.requestId,
        });
      } else if (operation === "retry" && action.status?.canRetry === true) {
        await client.rpc.mailAgent.retry({
          actionId: action.id,
          mailboxId,
          runId: action.status.id,
        });
      } else {
        await client.rpc.mailAgent.update({
          actionId: action.id,
          enabled,
          instruction: reviewed ? undefined : instruction,
          mailboxId,
          version: action.version,
        });
      }
    },
    mutationKey: ["mail", mailboxId, "edit-action"],
    networkMode: "always",
    onSettled: async () => {
      await Promise.all([
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.mailAgent.list.queryKey({
            input: { mailboxId },
          }),
        }),
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.mailAgent.history.queryKey({
            input: { mailboxId },
          }),
        }),
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.mailAgent.threadResults.key({
            input: { mailboxId },
          }),
        }),
      ]);
    },
    onSuccess: close,
  });
  const busy = mutation.isPending;
  const limits = action?.restrictions;
  const save = () => {
    if (!action || (enabled && !action.enabled)) {
      Alert.alert(
        "Enable this action?",
        "It will run on matching new messages and may use your credits.",
        [
          { style: "cancel", text: "Cancel" },
          {
            onPress: () => {
              mutation.mutate("save");
            },
            text: "Enable",
          },
        ]
      );
    } else {
      mutation.mutate("save");
    }
  };
  const readOnly = reviewed && !action.enabled;
  const submit = instruction.trim() && changed ? save : null;
  return (
    <ToolEditor
      title={action ? "Mail action" : "New action"}
      close={close}
      error={mutation.error}
      busy={busy}
      dirty={action ? changed : !!instruction}
      save={readOnly ? undefined : submit}
    >
      {reviewed ? (
        <SettingsText>{instruction}</SettingsText>
      ) : (
        <ToolField
          label="What should happen when new mail arrives?"
          limit={4000}
          multiline
          value={instruction}
          onChange={setInstruction}
          disabled={busy}
        />
      )}
      {reviewed && (
        <SettingsText muted>
          Open the saved review on the web to edit or reactivate this action.
        </SettingsText>
      )}
      {action && !readOnly && (
        <SettingsRow
          label="Enabled"
          end={
            <Switch
              accessibilityLabel="Enabled"
              disabled={busy}
              value={enabled}
              onValueChange={setEnabled}
            />
          }
        />
      )}
      {!action && (
        <SettingsText muted>
          This action will apply to all incoming mail. Drafts are saved for your
          review.
        </SettingsText>
      )}
      {limits && (
        <SettingsText muted>
          {[
            limits.semantic,
            limits.senderAddresses.length
              ? `From ${limits.senderAddresses.join(", ")}`
              : "",
            limits.subjectIncludes.length
              ? `Subject includes ${limits.subjectIncludes.join(", ")}`
              : "",
            limits.bodyIncludes.length
              ? `Body includes ${limits.bodyIncludes.join(", ")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n") || "Applies to all incoming mail."}
        </SettingsText>
      )}
      {action?.status?.canRetry === true && (
        <Action
          secondary
          disabled={busy || changed}
          label="Retry last run"
          onPress={() => {
            Alert.alert("Retry this action?", "This may use your credits.", [
              { style: "cancel", text: "Cancel" },
              {
                onPress: () => {
                  mutation.mutate("retry");
                },
                text: "Retry",
              },
            ]);
          }}
        />
      )}
    </ToolEditor>
  );
};
