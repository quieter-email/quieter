"use client";

import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { ComposeDialogController } from "@quieter/app/features/compose/components/use-compose-dialog-controller";
import {
  dedupeAddresses,
  extractMailAddress,
  findInvalidMailAddresses,
  formatInvalidMailAddressMessage,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { parseSender } from "@quieter/mail/thread-list";
import { AutocompleteField } from "@quieter/ui/autocomplete";
import { Button } from "@quieter/ui/button";
import {
  ComposerContextChip,
  ComposerFieldRow,
  ComposerInputGroup,
} from "@quieter/ui/composer-chrome";
import { Icon } from "@quieter/ui/icon";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import type { ComponentProps, ReactNode } from "react";
import { useRef, useState } from "react";

import {
  applyRecipientCompletion,
  filterRecipientSuggestions,
  getRecipientCompletion,
} from "../domain/recipient-completion";
import type { RecipientCompletion } from "../domain/recipient-completion";
import { useRecipientSuggestions } from "./use-recipient-suggestions";
import type { RecipientSuggestionScope } from "./use-recipient-suggestions";

type RecipientFieldName = "bcc" | "cc" | "to";

const recipientFieldNames = ["to", "cc", "bcc"] as const;

const RecipientInput = ({
  error,
  inline,
  label,
  onValueChange,
  otherFields,
  suggestionScope,
  trailing,
  value,
  ...props
}: Pick<
  ComponentProps<typeof AutocompleteField>,
  "disabled" | "onBlur" | "placeholder" | "value"
> &
  Pick<
    ComponentProps<typeof ComposerFieldRow>,
    "error" | "label" | "trailing"
  > & {
    inline?: boolean;
    onValueChange: (value: string) => void;
    otherFields: readonly string[];
    suggestionScope: RecipientSuggestionScope | null;
  }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editingRecipients, setEditingRecipients] = useState(false);
  const [editing, setEditing] = useState<{
    input: string;
    value: string;
  } | null>(null);
  const [active, setActive] = useState<{
    completion: RecipientCompletion;
    scopeId: string;
    value: string;
  } | null>(null);
  const entries = splitMailAddressList(value);
  const lastEntry = entries.at(-1) ?? "";
  const invalidEntries = findInvalidMailAddresses(value);
  const savedInput = invalidEntries.includes(lastEntry) ? lastEntry : "";
  const typedInput = editing?.value === value ? editing.input : null;
  const input = typedInput ?? savedInput;
  const recipients = input.trim() ? entries.slice(0, -1) : entries;
  const visibleErrors =
    typedInput?.trim() && savedInput
      ? invalidEntries.slice(0, -1)
      : invalidEntries;
  // A value or scope that changed underneath the caret closes the list.
  const completion =
    active &&
    active.scopeId === suggestionScope?.id &&
    active.value === value &&
    props.disabled !== true
      ? active.completion
      : null;
  const loaded = useRecipientSuggestions(suggestionScope, completion);
  const suggestions = completion
    ? filterRecipientSuggestions({
        completion,
        otherFields: [...recipients, ...otherFields],
        suggestions: loaded,
        value: input,
      })
    : [];
  const dismiss = () => {
    setActive(null);
  };
  const update = (nextRecipients: string[], nextInput: string) => {
    const pending = nextInput.trim();
    const nextValue = (
      pending ? [...nextRecipients, pending] : nextRecipients
    ).join(", ");
    setEditing({ input: nextInput, value: nextValue });
    if (nextValue !== value) {
      onValueChange(nextValue);
    }
    return nextValue;
  };
  const addRecipients = (additions: string[], nextInput: string) => {
    if (additions.length === 0) {
      return update(recipients, nextInput);
    }
    const fresh = dedupeAddresses(additions, [
      ...recipients,
      ...otherFields.flatMap(splitMailAddressList),
    ]);
    if (fresh.length !== additions.length) {
      toast("Skipped recipients already in To, Cc or Bcc.");
    }
    return update([...recipients, ...fresh], nextInput);
  };
  const removeRecipient = (index: number) => {
    dismiss();
    inputRef.current?.focus();
    update(
      recipients.filter((_, recipientIndex) => recipientIndex !== index),
      input
    );
  };
  const commitInput = () => {
    const pending = splitMailAddressList(input);
    if (pending.length === 0 || findInvalidMailAddresses(input).length > 0) {
      return false;
    }
    addRecipients(pending, "");
    return true;
  };
  const finishInput = () => {
    dismiss();
    if (!commitInput()) {
      setEditing(null);
    }
  };
  const renderRow = (children: ReactNode) => {
    const message =
      error ??
      (visibleErrors.length
        ? formatInvalidMailAddressMessage(visibleErrors)
        : undefined);
    return (
      <ComposerFieldRow error={message} label={label} trailing={trailing}>
        {children}
      </ComposerFieldRow>
    );
  };

  const [onlyRecipient] = recipients;
  if (
    inline === true &&
    !editingRecipients &&
    !input &&
    recipients.length === 1 &&
    onlyRecipient &&
    invalidEntries.length === 0
  ) {
    const address = extractMailAddress(onlyRecipient);
    const name =
      address === onlyRecipient ? undefined : parseSender(onlyRecipient).name;
    return renderRow(
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <Button
          aria-label={`Edit recipients, ${onlyRecipient}`}
          className="-ms-2 min-w-0 shrink"
          data-compose-recipient-field
          disabled={props.disabled}
          onClick={() => {
            setEditingRecipients(true);
          }}
          size="xs"
          title={onlyRecipient}
          type="button"
          variant="ghost"
        >
          <Text as="span" size="caption" truncate>
            {name || address}
          </Text>
          <Icon aria-hidden icon={ArrowDown01Icon} />
        </Button>
        {name ? (
          <Text as="span" size="micro" title={address} tone="muted" truncate>
            {address}
          </Text>
        ) : null}
      </div>
    );
  }

  return renderRow(
    <ComposerInputGroup>
      {recipients.map((recipient, index) => {
        const invalid = invalidEntries.includes(recipient);
        const address = invalid ? recipient : extractMailAddress(recipient);
        const name = address === recipient ? "" : parseSender(recipient).name;
        return (
          <ComposerContextChip
            description={name ? address : undefined}
            disabled={props.disabled}
            invalid={invalid}
            // Older drafts can contain duplicate addresses.
            // oxlint-disable-next-line react/no-array-index-key
            key={`${recipient}-${index}`}
            label={name || address}
            onRemove={() => {
              removeRecipient(index);
            }}
          />
        );
      })}
      <AutocompleteField
        {...props}
        aria-invalid={!!error || visibleErrors.length > 0}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the input when the recipient summary is opened.
        autoFocus={editingRecipients}
        chrome="composer-token"
        inputRef={inputRef}
        onBlur={(event) => {
          finishInput();
          props.onBlur?.(event);
        }}
        onCaretChange={(caret) => {
          if (
            active &&
            (caret === null ||
              caret <= active.completion.start ||
              caret > active.completion.end)
          ) {
            dismiss();
          }
        }}
        onDismiss={dismiss}
        onFocus={() => {
          suggestionScope?.warm();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
            event.preventDefault();
            finishInput();
          } else if (
            event.key === "Backspace" &&
            !input &&
            recipients.length > 0
          ) {
            event.preventDefault();
            removeRecipient(recipients.length - 1);
          }
        }}
        onPaste={(event) => {
          const { selectionEnd, selectionStart } = event.currentTarget;
          const pasted = `${input.slice(0, selectionStart ?? 0)}${event.clipboardData.getData("text/plain")}${input.slice(selectionEnd ?? input.length)}`;
          const addresses = splitMailAddressList(pasted);
          const last = addresses.at(-1);
          if (last === undefined) {
            return;
          }
          const pending = findInvalidMailAddresses(last).length > 0;
          if (pending && addresses.length === 1) {
            return;
          }
          event.preventDefault();
          dismiss();
          if (pending) {
            addresses.pop();
          }
          addRecipients(addresses, pending ? last : "");
        }}
        onSuggestionSelect={(email) => {
          if (completion) {
            const next = applyRecipientCompletion(input, completion, email);
            dismiss();
            addRecipients(splitMailAddressList(next.value), "");
            return 0;
          }
          return input.length;
        }}
        onValueChange={(nextValue, { caret, typed }) => {
          if (
            typed &&
            caret === nextValue.length &&
            nextValue === `${input} ` &&
            commitInput()
          ) {
            dismiss();
            return;
          }
          // Keep the final fragment editable while splitting delimiters outside quoted addresses.
          const parts = splitMailAddressList(`${nextValue}x`);
          const tail = parts.pop()?.slice(0, -1) ?? "";
          let nextInput = tail === nextValue.trimStart() ? nextValue : tail;
          const last = parts.at(-1);
          if (!tail && last && findInvalidMailAddresses(last).length > 0) {
            parts.pop();
            nextInput = last;
          }
          const nextFieldValue = addRecipients(parts, nextInput);
          const nextCompletion =
            typed &&
            caret !== null &&
            nextInput === nextValue &&
            suggestionScope
              ? getRecipientCompletion(nextInput, caret)
              : null;
          if (nextCompletion) {
            suggestionScope?.warm();
          }
          setActive(
            nextCompletion && suggestionScope
              ? {
                  completion: nextCompletion,
                  scopeId: suggestionScope.id,
                  value: nextFieldValue,
                }
              : null
          );
        }}
        open={completion !== null}
        placeholder={recipients.length ? undefined : props.placeholder}
        spellCheck={false}
        suggestions={suggestions.map(({ email, name }) =>
          name?.trim()
            ? { description: email, label: name, value: email }
            : { label: email, value: email }
        )}
        value={input}
      />
    </ComposerInputGroup>
  );
};

export const ComposeRecipientField = ({
  disabled,
  form,
  handleUserDraftChange,
  inline,
  label,
  name,
  placeholder,
  suggestionScope,
  trailing,
  ...inputProps
}: Pick<ComposeDialogController, "form" | "handleUserDraftChange"> & {
  "data-compose-recipient-field"?: boolean;
  disabled?: boolean;
  inline?: boolean;
  label: string;
  name: RecipientFieldName;
  placeholder?: string;
  suggestionScope: RecipientSuggestionScope | null;
  trailing?: ReactNode;
}) => (
  <form.Field name={name}>
    {(field) => {
      const [error] = field.state.meta.errors;
      return (
        <form.Subscribe
          selector={({ values }) =>
            recipientFieldNames
              .filter((fieldName) => fieldName !== name)
              .map((fieldName) => values[fieldName])
          }
        >
          {(otherFields) => (
            <RecipientInput
              {...inputProps}
              disabled={disabled}
              error={error?.message}
              inline={inline}
              label={label}
              onBlur={() => {
                field.handleBlur();
              }}
              onValueChange={(nextValue) => {
                handleUserDraftChange();
                field.handleChange(nextValue);
              }}
              otherFields={otherFields}
              placeholder={placeholder}
              suggestionScope={suggestionScope}
              trailing={trailing}
              value={field.state.value}
            />
          )}
        </form.Subscribe>
      );
    }}
  </form.Field>
);
