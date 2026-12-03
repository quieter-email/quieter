"use client";

import { Add01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import {
  useRecipientSuggestions,
  useRecipientSuggestionScope,
} from "@quieter/app/features/compose/components/use-recipient-suggestions";
import type { ActionRestrictions } from "@quieter/app/features/mail-actions/domain/action-restrictions";
import { extractMailAddress } from "@quieter/mail/compose/schema";
import { AutocompleteField } from "@quieter/ui/autocomplete";
import { Button } from "@quieter/ui/button";
import {
  ComposerContextChip,
  ComposerInputGroup,
} from "@quieter/ui/composer-chrome";
import { FieldControl } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { KeyboardEvent } from "react";
import { useState } from "react";
import { z } from "zod";

type Condition = "body" | "semantic" | "sender" | "subject";
type SenderDraft = {
  errorId?: string;
  onChange: (value: string) => void;
  value: string;
};

const conditions = [
  { addLabel: "Sender", id: "sender", label: "From" },
  { addLabel: "Subject", id: "subject", label: "Subject contains" },
  { addLabel: "Message text", id: "body", label: "Message contains" },
  { addLabel: "Kind of mail", id: "semantic", label: "Looks like" },
] as const satisfies readonly {
  addLabel: string;
  id: Condition;
  label: string;
}[];

const termLimits = { body: 8, sender: 32, subject: 8 } as const;

const TermsField = ({
  disabled,
  focusOnMount,
  label,
  limit,
  mailboxId,
  onChange,
  placeholder,
  senderDraft,
  terms,
}: {
  disabled: boolean;
  focusOnMount: boolean;
  label: string;
  limit: number;
  /** Suggests known senders from this mailbox when set. */
  mailboxId: string | null;
  onChange: (terms: string[]) => void;
  placeholder: string;
  senderDraft?: SenderDraft;
  terms: readonly string[];
}) => {
  const [phrase, setPhrase] = useState("");
  const [open, setOpen] = useState(false);
  const input = senderDraft?.value ?? phrase;
  const setInput = senderDraft?.onChange ?? setPhrase;
  const scope = useRecipientSuggestionScope({
    enabled: mailboxId !== null && !disabled,
    mailboxId,
    preload: true,
  });
  const query = input.trim();
  const loaded = useRecipientSuggestions(
    open && query ? scope : null,
    open && query ? { end: input.length, prefix: "", query, start: 0 } : null
  );
  const seen = new Set(terms.map((term) => term.toLowerCase()));
  const suggestions = loaded
    .filter(({ email }) => !seen.has(email.toLowerCase()))
    .map(({ email, name }) => ({
      description: name ? email : undefined,
      label: name ?? email,
      value: email,
    }));
  const commit = (value: string) => {
    const next = (
      mailboxId === null ? value.trim() : extractMailAddress(value.trim())
    ).trim();
    if (
      !next ||
      seen.has(next.toLowerCase()) ||
      terms.length >= limit ||
      (mailboxId !== null && !z.email().safeParse(next).success)
    ) {
      return false;
    }
    onChange([...terms, mailboxId === null ? next : next.toLowerCase()]);
    setInput("");
    return true;
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if ((event.key === "Enter" || event.key === ",") && query) {
      event.preventDefault();
      setOpen(false);
      commit(input);
    } else if (event.key === "Backspace" && !input && terms.length > 0) {
      event.preventDefault();
      onChange(terms.slice(0, -1));
    }
  };
  const inputProps = {
    "aria-describedby": senderDraft?.errorId,
    "aria-invalid": senderDraft?.errorId ? true : undefined,
    "aria-label": label,
    autoFocus: focusOnMount,
    disabled: disabled || terms.length >= limit,
    onKeyDown: handleKeyDown,
    placeholder: terms.length === 0 ? placeholder : undefined,
  };

  return (
    <ComposerInputGroup>
      {terms.map((term) => (
        <ComposerContextChip
          disabled={disabled}
          key={term}
          label={mailboxId === null ? `“${term}”` : term}
          onRemove={() => {
            onChange(terms.filter((candidate) => candidate !== term));
          }}
          surface="field"
        />
      ))}
      {mailboxId === null ? (
        <FieldControl
          {...inputProps}
          chrome="composer-token"
          className="min-w-24 flex-1"
          maxLength={160}
          onBlur={() => {
            commit(input);
          }}
          onChange={(event) => {
            setInput(event.currentTarget.value);
          }}
          value={input}
        />
      ) : (
        <AutocompleteField
          {...inputProps}
          chrome="composer-token"
          className="min-w-32 flex-1"
          onBlur={() => {
            setOpen(false);
            commit(input);
          }}
          onDismiss={() => {
            setOpen(false);
          }}
          onFocus={() => {
            scope?.warm();
          }}
          onSuggestionSelect={(email) => {
            setOpen(false);
            commit(email);
            return 0;
          }}
          onValueChange={(value) => {
            setInput(value);
            setOpen(true);
          }}
          open={open}
          suggestions={suggestions}
          value={input}
        />
      )}
    </ComposerInputGroup>
  );
};

/**
 * Conditions for when an action runs. It starts at all incoming mail and
 * reveals only the conditions the reader adds; the caller shows the summary.
 */
export const ActionRestrictionsEditor = ({
  disabled = false,
  mailboxId,
  onChange,
  senderDraft,
  value,
}: {
  disabled?: boolean;
  mailboxId: string;
  onChange: (value: ActionRestrictions) => void;
  senderDraft: SenderDraft;
  value: ActionRestrictions;
}) => {
  const [added, setAdded] = useState<ReadonlySet<Condition>>(() => new Set());
  // The add button unmounts on click, so focus moves to the field it reveals.
  const [lastAdded, setLastAdded] = useState<Condition | null>(null);
  const hasValue: Record<Condition, boolean> = {
    body: value.bodyIncludes.length > 0,
    semantic: value.semantic.trim().length > 0,
    sender: value.senderAddresses.length > 0 || senderDraft.value.length > 0,
    subject: value.subjectIncludes.length > 0,
  };
  const shown = conditions.filter(
    (condition) => hasValue[condition.id] || added.has(condition.id)
  );
  const available = conditions.filter(
    (condition) => !hasValue[condition.id] && !added.has(condition.id)
  );
  const remove = (condition: Condition) => {
    if (condition === "sender") {
      senderDraft.onChange("");
    }
    setAdded((current) => {
      const next = new Set(current);
      next.delete(condition);
      return next;
    });
    onChange({
      ...value,
      ...(condition === "body" ? { bodyIncludes: [] } : {}),
      ...(condition === "semantic" ? { semantic: "" } : {}),
      ...(condition === "sender" ? { senderAddresses: [] } : {}),
      ...(condition === "subject" ? { subjectIncludes: [] } : {}),
    });
  };

  return (
    <fieldset className="@container min-w-0 space-y-3">
      <legend className="sr-only">When this action runs</legend>
      {shown.length > 0 ? (
        <ul className="space-y-2">
          {shown.map((condition) => (
            <li
              className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 gap-y-1 @md:grid-cols-[8rem_minmax(0,1fr)_auto] @md:items-center"
              key={condition.id}
            >
              <Text
                as="span"
                className="col-span-2 @md:col-span-1"
                size="sm"
                tone="muted"
              >
                {condition.label}
              </Text>
              {condition.id === "semantic" ? (
                <FieldControl
                  aria-label="Kind of mail"
                  // oxlint-disable-next-line jsx-a11y/no-autofocus -- Only the field the reader just added takes focus.
                  autoFocus={lastAdded === "semantic"}
                  chrome="composer"
                  disabled={disabled}
                  maxLength={320}
                  onChange={(event) => {
                    onChange({ ...value, semantic: event.currentTarget.value });
                  }}
                  placeholder="Invoices and receipts"
                  value={value.semantic}
                />
              ) : (
                <TermsField
                  disabled={disabled}
                  focusOnMount={lastAdded === condition.id}
                  label={condition.label}
                  limit={termLimits[condition.id]}
                  mailboxId={condition.id === "sender" ? mailboxId : null}
                  onChange={(terms) => {
                    onChange({
                      ...value,
                      ...(condition.id === "body"
                        ? { bodyIncludes: terms }
                        : {}),
                      ...(condition.id === "sender"
                        ? { senderAddresses: terms }
                        : {}),
                      ...(condition.id === "subject"
                        ? { subjectIncludes: terms }
                        : {}),
                    });
                  }}
                  placeholder={
                    condition.id === "sender"
                      ? "Name or address"
                      : "Type a phrase, then press Enter"
                  }
                  senderDraft={
                    condition.id === "sender" ? senderDraft : undefined
                  }
                  terms={
                    {
                      body: value.bodyIncludes,
                      sender: value.senderAddresses,
                      subject: value.subjectIncludes,
                    }[condition.id]
                  }
                />
              )}
              <IconButtonTooltip label={`Remove ${condition.addLabel}`}>
                <Button
                  aria-label={`Remove ${condition.addLabel}`}
                  disabled={disabled}
                  onClick={() => {
                    remove(condition.id);
                  }}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <Icon aria-hidden icon={Cancel01Icon} />
                </Button>
              </IconButtonTooltip>
            </li>
          ))}
        </ul>
      ) : null}
      {shown.length > 1 ? (
        <Text as="p" size="caption" tone="muted">
          Mail must match every condition. Any listed sender counts.
        </Text>
      ) : null}
      {available.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          <Text as="span" className="me-1" size="caption" tone="muted">
            {shown.length === 0 ? "Narrow it to" : "Add"}
          </Text>
          {available.map((condition) => (
            <Button
              disabled={disabled}
              key={condition.id}
              onClick={() => {
                setAdded((current) => new Set([...current, condition.id]));
                setLastAdded(condition.id);
              }}
              size="xs"
              type="button"
              variant="secondary"
            >
              <Icon aria-hidden icon={Add01Icon} />
              {condition.addLabel}
            </Button>
          ))}
        </div>
      ) : null}
    </fieldset>
  );
};
