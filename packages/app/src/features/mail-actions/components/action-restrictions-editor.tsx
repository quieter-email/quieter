"use client";

import {
  Add01Icon,
  ArrowDown01Icon,
  Cancel01Icon,
  FilterHorizontalIcon,
  SparklesIcon,
  TextAlignLeftIcon,
  TextIcon,
  UserIcon,
} from "@hugeicons/core-free-icons";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { FieldControl } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Text } from "@quieter/ui/text";
import type { KeyboardEvent } from "react";
import { useRef, useState } from "react";
import { z } from "zod";

export type Condition = "body" | "semantic" | "sender" | "subject";
export type TermDrafts = Record<Exclude<Condition, "semantic">, string>;
type TermDraft = {
  error?: { id: string; message: string };
  onChange: (value: string) => void;
  value: string;
};

const conditions = [
  {
    icon: UserIcon,
    id: "sender",
    label: "From",
    placeholder: "Name or address",
  },
  {
    icon: TextIcon,
    id: "subject",
    label: "Subject contains",
    placeholder: "Type a phrase, then press Enter",
  },
  {
    icon: TextAlignLeftIcon,
    id: "body",
    label: "Message contains",
    placeholder: "Type a phrase, then press Enter",
  },
  {
    icon: SparklesIcon,
    id: "semantic",
    label: "Looks like",
    placeholder: "Invoices and receipts",
  },
] as const satisfies readonly {
  icon: typeof UserIcon;
  id: Condition;
  label: string;
  placeholder: string;
}[];

const termLimits = { body: 8, sender: 32, subject: 8 } as const;

/**
 * Shown conditions have a value or were added and left empty; the rest can
 * still be added.
 */
export const splitConditions = (
  value: ActionRestrictions,
  selected?: ReadonlySet<Condition>
) => {
  const hasValue: Record<Condition, boolean> = {
    body: value.bodyIncludes.length > 0,
    semantic: value.semantic.trim().length > 0,
    sender: value.senderAddresses.length > 0,
    subject: value.subjectIncludes.length > 0,
  };
  const shown = conditions.filter(
    ({ id }) => selected?.has(id) ?? hasValue[id]
  );
  return {
    available: conditions
      .filter((condition) => !shown.includes(condition))
      .map((condition) => condition.id),
    incomplete: shown.some(({ id }) => !hasValue[id]),
    shown,
  };
};

const TermsField = ({
  disabled,
  draft,
  focusOnMount,
  label,
  limit,
  mailboxId,
  onChange,
  placeholder,
  terms,
}: {
  disabled: boolean;
  draft: TermDraft;
  focusOnMount: boolean;
  label: string;
  limit: number;
  /** Suggests known senders from this mailbox when set. */
  mailboxId: string | null;
  onChange: (terms: string[]) => void;
  placeholder: string;
  terms: readonly string[];
}) => {
  const [open, setOpen] = useState(false);
  const { value: input, onChange: setInput } = draft;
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
    "aria-describedby": draft.error?.id,
    "aria-invalid": draft.error ? true : undefined,
    "aria-label": label,
    autoFocus: focusOnMount,
    disabled: disabled || terms.length >= limit,
    onKeyDown: handleKeyDown,
    placeholder: terms.length === 0 ? placeholder : undefined,
  };

  return (
    <ComposerInputGroup size="sm">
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

const rowGridClassName =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-1 @md:grid-cols-[6rem_minmax(0,28rem)_auto]";

/**
 * The conditions an action has, one labelled row each. Mail must match every
 * row; the caller owns which conditions are shown and how they are added.
 */
export const ActionConditionRows = ({
  disabled,
  drafts,
  focusCondition,
  mailboxId,
  onChange,
  onDraftChange,
  onRemove,
  senderError,
  shown,
  value,
}: {
  disabled: boolean;
  drafts: TermDrafts;
  /** The condition the reader just added; its field takes focus. */
  focusCondition: Condition | null;
  mailboxId: string;
  onChange: (value: ActionRestrictions) => void;
  onDraftChange: (id: keyof TermDrafts, value: string) => void;
  onRemove: (condition: Condition) => void;
  senderError?: TermDraft["error"];
  shown: ReturnType<typeof splitConditions>["shown"];
  value: ActionRestrictions;
}) => (
  <fieldset className="@container min-w-0">
    <legend className="sr-only">When this action runs</legend>
    <ul className="space-y-2">
      {shown.map((condition) => (
        <li className={rowGridClassName} key={condition.id}>
          <div className="col-span-2 @md:col-span-1 @md:pt-1.5">
            <Text as="span" size="sm" tone="muted">
              {condition.label}
            </Text>
          </div>
          <div className="min-w-0 space-y-1.5">
            {condition.id === "semantic" ? (
              <FieldControl
                aria-label={condition.label}
                // oxlint-disable-next-line jsx-a11y/no-autofocus -- Only the field the reader just added takes focus.
                autoFocus={focusCondition === "semantic"}
                disabled={disabled}
                maxLength={320}
                onChange={(event) => {
                  onChange({ ...value, semantic: event.currentTarget.value });
                }}
                placeholder={condition.placeholder}
                value={value.semantic}
              />
            ) : (
              <TermsField
                disabled={disabled}
                draft={{
                  error: condition.id === "sender" ? senderError : undefined,
                  onChange: (input) => {
                    onDraftChange(condition.id, input);
                  },
                  value: drafts[condition.id],
                }}
                focusOnMount={focusCondition === condition.id}
                label={condition.label}
                limit={termLimits[condition.id]}
                mailboxId={condition.id === "sender" ? mailboxId : null}
                onChange={(terms) => {
                  onChange({
                    ...value,
                    ...(condition.id === "body" ? { bodyIncludes: terms } : {}),
                    ...(condition.id === "sender"
                      ? { senderAddresses: terms }
                      : {}),
                    ...(condition.id === "subject"
                      ? { subjectIncludes: terms }
                      : {}),
                  });
                }}
                placeholder={condition.placeholder}
                terms={
                  {
                    body: value.bodyIncludes,
                    sender: value.senderAddresses,
                    subject: value.subjectIncludes,
                  }[condition.id]
                }
              />
            )}
            {condition.id === "sender" && senderError ? (
              <Text
                id={senderError.id}
                role="alert"
                size="caption"
                tone="destructive"
              >
                {senderError.message}
              </Text>
            ) : null}
          </div>
          <div className="flex h-8 items-center">
            <IconButtonTooltip label={`Remove ${condition.label}`}>
              <Button
                aria-label={`Remove ${condition.label}`}
                disabled={disabled}
                onClick={() => {
                  onRemove(condition.id);
                }}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <Icon aria-hidden icon={Cancel01Icon} />
              </Button>
            </IconButtonTooltip>
          </div>
        </li>
      ))}
      {shown.length > 1 ? (
        <li className={rowGridClassName}>
          <Text
            as="p"
            className="col-span-2 @md:col-span-1 @md:col-start-2"
            size="caption"
            tone="muted"
          >
            Mail must match every condition. Any listed sender counts.
          </Text>
        </li>
      ) : null}
    </ul>
  </fieldset>
);

/**
 * Adds one condition from a menu. With none set it reads as the action's
 * scope, all incoming mail, so the default needs no extra label.
 */
export const AddConditionMenu = ({
  available,
  defaultOpen = false,
  disabled,
  hasConditions,
  onAdd,
}: {
  available: readonly Condition[];
  defaultOpen?: boolean;
  disabled: boolean;
  hasConditions: boolean;
  onAdd: (condition: Condition) => void;
}) => {
  // The new field takes focus, so closing after a choice must not return it.
  const choseCondition = useRef(false);
  return (
    <DropdownMenu
      defaultOpen={defaultOpen}
      onOpenChange={(open) => {
        if (open) {
          choseCondition.current = false;
        }
      }}
    >
      <DropdownMenuTrigger
        aria-label={
          hasConditions
            ? "Add a condition"
            : "Runs on all incoming mail. Add a condition"
        }
        disabled={disabled}
        render={<Button size="sm" type="button" variant="secondary" />}
      >
        {hasConditions ? (
          <>
            <Icon aria-hidden icon={Add01Icon} />
            Condition
          </>
        ) : (
          <>
            <Icon aria-hidden icon={FilterHorizontalIcon} />
            All incoming mail
            <Icon aria-hidden icon={ArrowDown01Icon} tone="muted" />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        finalFocus={() => !choseCondition.current}
      >
        {conditions
          .filter((condition) => available.includes(condition.id))
          .map((condition) => (
            <DropdownMenuItem
              key={condition.id}
              onSelect={() => {
                choseCondition.current = true;
                onAdd(condition.id);
              }}
            >
              <Icon aria-hidden icon={condition.icon} />
              {condition.label}
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
