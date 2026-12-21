"use client";

import { Mail01Icon, Mic01Icon } from "@hugeicons/core-free-icons";
import { useUnsavedChangesGuard } from "@quieter/app/components/unsaved-changes-guard";
import {
  ActionConditionRows,
  AddConditionMenu,
  splitConditions,
} from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import type {
  Condition,
  TermDrafts,
} from "@quieter/app/features/mail-actions/components/action-restrictions-editor";
import { actionModeIcons } from "@quieter/app/features/mail-actions/components/mail-action-row";
import {
  describeEffect,
  getActionBlock,
  getActionGate,
} from "@quieter/app/features/mail-actions/domain/action-capabilities";
import type {
  MailAction,
  MailActionList,
} from "@quieter/app/features/mail-actions/domain/action-capabilities";
import { ALL_MAIL_RESTRICTIONS } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { useDictation } from "@quieter/app/lib/use-dictation";
import { extractMailAddress } from "@quieter/mail/compose/schema";
import type { RouterInputs } from "@quieter/orpc";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import {
  ComposerDictationControl,
  PromptComposerFrame,
} from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { Textarea } from "@quieter/ui/textarea";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { z } from "zod";

import { ActionNotice } from "./action-notice";
import { AutomationEditor } from "./automation-editor";

const MAX_INSTRUCTION_LENGTH = 4000;
const emptyDrafts: TermDrafts = { body: "", sender: "", subject: "" };

const includeDraft = (terms: string[], input: string) => {
  const term = input.trim();
  return term &&
    !terms.some((item) => item.toLowerCase() === term.toLowerCase())
    ? [...terms, term]
    : terms;
};

export type ActionEditorTarget =
  | { kind: "add" }
  | { action: MailAction; kind: "edit" };

/**
 * The one place to create or change a quick action: When (conditions) and
 * Then (the instruction, typed or dictated), with what enabling it means.
 * Nothing submits on Enter; only the footer action saves.
 */
export const ActionEditorDialog = ({
  latest,
  list,
  mailboxId,
  onClose,
  onSaved,
  target,
}: {
  /** The newest saved copy of the edited action, to catch remote changes. */
  latest: MailAction | undefined;
  list: MailActionList;
  mailboxId: string;
  onClose: () => void;
  onSaved: () => void;
  target: ActionEditorTarget;
}) => {
  const base = target.kind === "edit" ? target.action : null;
  const initialInstruction = base?.instruction ?? "";
  const initialRestrictions = base?.restrictions ?? ALL_MAIL_RESTRICTIONS;
  const queryClient = useQueryClient();
  const whenId = useId();
  const thenId = useId();
  const senderErrorId = useId();
  const [open, setOpen] = useState(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // A retry of the same failed Add reuses its id so the server can dedupe a
  // save whose response was lost.
  const pendingCreate = useRef<{ key: string; requestId: string } | null>(null);
  const [instruction, setInstruction] = useState(initialInstruction);
  const [restrictions, setRestrictions] = useState(initialRestrictions);
  const [drafts, setDrafts] = useState(emptyDrafts);
  const [selected, setSelected] = useState<ReadonlySet<Condition>>(
    () =>
      new Set(splitConditions(initialRestrictions).shown.map(({ id }) => id))
  );
  // Focus follows the condition the reader just added.
  const [focusCondition, setFocusCondition] = useState<Condition | null>(null);
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: orpc.mailAgent.list.key({ input: { mailboxId } }),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.mailAgent.threadResults.key({ input: { mailboxId } }),
      }),
    ]);
  };
  const create = useMutation({
    ...orpc.mailAgent.create.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-create" });
    },
    onSettled: invalidate,
  });
  const update = useMutation({
    ...orpc.mailAgent.update.mutationOptions(),
    onError: (error) => {
      toastError(error, { boundary: "mail-action-update" });
    },
    onSettled: invalidate,
  });
  const pending = create.isPending || update.isPending;
  const dictation = useDictation({
    boundary: "mail-actions",
    enabled: list.canManage && list.automationEnabled,
    mailboxId,
    onTranscript: (text) => {
      setInstruction((current) =>
        (current.trim() ? `${current.trimEnd()} ${text}` : text).slice(
          0,
          MAX_INSTRUCTION_LENGTH
        )
      );
      inputRef.current?.focus();
    },
  });
  const dictating =
    dictation.isRecording || dictation.isStarting || dictation.isTranscribing;
  const trimmed = instruction.trim();
  const sender = extractMailAddress(drafts.sender).trim().toLowerCase();
  const invalidSender =
    Boolean(drafts.sender.trim()) && !z.email().safeParse(sender).success;
  const submittedRestrictions = {
    ...restrictions,
    bodyIncludes: includeDraft(restrictions.bodyIncludes, drafts.body),
    semantic: restrictions.semantic.trim(),
    senderAddresses: includeDraft(restrictions.senderAddresses, sender),
    subjectIncludes: includeDraft(restrictions.subjectIncludes, drafts.subject),
  };
  const { available, incomplete, shown } = splitConditions(
    submittedRestrictions,
    selected
  );
  const dirty =
    instruction !== initialInstruction ||
    Object.values(drafts).some(Boolean) ||
    JSON.stringify(restrictions) !== JSON.stringify(initialRestrictions);
  const instructionChanged = base !== null && trimmed !== base.instruction;
  const changedRemotely =
    open &&
    base !== null &&
    !pending &&
    (latest === undefined || latest.version !== base.version);
  const gate = base === null || base.enabled ? getActionGate(list) : null;
  const block = base?.enabled === true ? getActionBlock(base, list) : null;
  let notice: string | null = null;
  if (changedRemotely) {
    notice =
      latest === undefined
        ? "This action was deleted in another window."
        : "This action changed in another window. Copy your edits, then cancel and reopen the action to see the latest version.";
  } else if (gate) {
    notice = gate.message;
  } else if (block) {
    notice = block;
  }
  const disabled =
    !list.canManage ||
    changedRemotely ||
    gate !== null ||
    block !== null ||
    (base !== null && !dirty) ||
    !trimmed ||
    pending ||
    dictating ||
    invalidSender ||
    incomplete;
  const { dialog: discardDialog, discardThen } = useUnsavedChangesGuard({
    dirty: open && dirty && !pending,
  });
  const requestClose = () => {
    if (pending) {
      return;
    }
    if (dictating) {
      dictation.cancel();
    }
    void discardThen(() => {
      setOpen(false);
    });
  };
  const dictationLabel = dictation.isSupported
    ? "Dictate"
    : "Dictation is unavailable in this browser";
  const effectMode = base !== null && !instructionChanged ? base.mode : null;
  const conditionCount = shown.length;

  const submit = async () => {
    if (disabled) {
      return;
    }
    try {
      if (base === null) {
        const key = JSON.stringify([mailboxId, trimmed, submittedRestrictions]);
        if (pendingCreate.current?.key !== key) {
          pendingCreate.current = { key, requestId: crypto.randomUUID() };
        }
        await create.mutateAsync({
          instruction: trimmed,
          mailboxId,
          requestId: pendingCreate.current.requestId,
          restrictions: submittedRestrictions,
        });
        pendingCreate.current = null;
      } else {
        const input: RouterInputs["mailAgent"]["update"] = {
          actionId: base.id,
          mailboxId,
          restrictions: submittedRestrictions,
          version: base.version,
        };
        await update.mutateAsync(
          instructionChanged ? { ...input, instruction: trimmed } : input
        );
      }
    } catch {
      return;
    }
    onSaved();
    setOpen(false);
  };

  let effectHeading = "Before you enable this action";
  if (base?.enabled === false) {
    effectHeading = "This action stays paused after you save";
  } else if (base !== null) {
    effectHeading = "After you save, this action";
  }

  return (
    <AutomationEditor
      open={open}
      onClosed={onClose}
      pending={pending}
      onRequestClose={requestClose}
      initialFocus={inputRef}
      title={base === null ? "New AI action" : "Edit AI action"}
      description="Only you manage this action. Each run uses your team’s AI balance."
    >
      <form
        className="space-y-8"
        aria-label={base === null ? "New AI action" : "Edit AI action"}
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <ActionNotice message={notice} />
        <section aria-labelledby={whenId} className="space-y-2">
          <Text as="h3" id={whenId} size="sm" weight="medium">
            When
          </Text>
          {conditionCount > 0 ? (
            <ActionConditionRows
              disabled={pending}
              drafts={drafts}
              focusCondition={focusCondition}
              mailboxId={mailboxId}
              onChange={setRestrictions}
              onDraftChange={(id, value) => {
                setDrafts((current) => ({ ...current, [id]: value }));
              }}
              onRemove={(condition) => {
                if (condition !== "semantic") {
                  setDrafts((current) => ({ ...current, [condition]: "" }));
                }
                setSelected((current) => {
                  const next = new Set(current);
                  next.delete(condition);
                  return next;
                });
                setRestrictions((current) => ({
                  ...current,
                  ...(condition === "body" ? { bodyIncludes: [] } : {}),
                  ...(condition === "semantic" ? { semantic: "" } : {}),
                  ...(condition === "sender" ? { senderAddresses: [] } : {}),
                  ...(condition === "subject" ? { subjectIncludes: [] } : {}),
                }));
              }}
              senderError={
                invalidSender
                  ? {
                      id: senderErrorId,
                      message:
                        "Enter a full address, such as alice@example.com.",
                    }
                  : undefined
              }
              shown={shown}
              value={restrictions}
            />
          ) : null}
          {incomplete && !invalidSender ? (
            <Text aria-live="polite" size="caption" tone="muted">
              Fill in each condition or remove the ones you don’t need.
            </Text>
          ) : null}
          {available.length > 0 ? (
            <AddConditionMenu
              available={available}
              disabled={pending}
              hasConditions={conditionCount > 0}
              onAdd={(condition) => {
                setSelected((current) => new Set([...current, condition]));
                setFocusCondition(condition);
              }}
            />
          ) : null}
        </section>
        <section aria-labelledby={thenId} className="space-y-2">
          <Text as="h3" id={thenId} size="sm" weight="medium">
            Then
          </Text>
          <PromptComposerFrame>
            <Textarea
              aria-labelledby={thenId}
              disabled={pending}
              maxLength={MAX_INSTRUCTION_LENGTH}
              onChange={(event) => {
                setInstruction(event.currentTarget.value);
              }}
              placeholder="Draft a reply asking for the deadline and budget"
              ref={inputRef}
              value={instruction}
              variant="prompt"
            />
            <div className="flex justify-end pb-0.5">
              {dictating ? (
                <ComposerDictationControl
                  onCancel={() => {
                    dictation.cancel();
                  }}
                  onFinish={() => {
                    void dictation.toggle();
                  }}
                  state={
                    dictation.isRecording
                      ? { analyser: dictation.analyser, phase: "recording" }
                      : {
                          phase: dictation.isStarting
                            ? "starting"
                            : "transcribing",
                        }
                  }
                />
              ) : (
                <IconButtonTooltip label={dictationLabel}>
                  <Button
                    aria-label={dictationLabel}
                    disabled={
                      pending ||
                      !list.canManage ||
                      !list.automationEnabled ||
                      !dictation.isSupported
                    }
                    onClick={() => {
                      void dictation.toggle();
                    }}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <Icon aria-hidden icon={Mic01Icon} />
                  </Button>
                </IconButtonTooltip>
              )}
            </div>
          </PromptComposerFrame>
        </section>
        <Surface padding="snug" variant="detail">
          <div className="space-y-2">
            <Text size="sm" weight="medium">
              {effectHeading}
            </Text>
            <ul className="space-y-1.5">
              <li className="flex items-start gap-2">
                <Icon
                  aria-hidden
                  className="mt-0.5 shrink-0"
                  icon={Mail01Icon}
                  size={14}
                  tone="muted"
                />
                <Text as="span" size="sm" tone="muted">
                  {conditionCount === 0
                    ? "Checks every new email in this inbox."
                    : "Checks new mail in this inbox that matches every condition above."}
                </Text>
              </li>
              <li className="flex items-start gap-2">
                <Icon
                  aria-hidden
                  className="mt-0.5 shrink-0"
                  icon={actionModeIcons[effectMode ?? "summarize"]}
                  size={14}
                  tone="muted"
                />
                <Text as="span" size="sm" tone="muted">
                  {describeEffect(effectMode, list)}
                </Text>
              </li>
            </ul>
          </div>
        </Surface>
        <ActionFooter>
          <Button
            disabled={pending}
            type="button"
            variant="secondary"
            onClick={requestClose}
          >
            Cancel
          </Button>
          <Button
            disabled={disabled}
            onClick={() => {
              void submit();
            }}
            pending={pending}
            pendingLabel={base === null ? "Enabling…" : "Saving…"}
            type="button"
          >
            {base === null ? "Enable action" : "Save"}
          </Button>
        </ActionFooter>
      </form>
      {discardDialog}
    </AutomationEditor>
  );
};
