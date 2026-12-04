"use client";

import { BracesIcon } from "@hugeicons/core-free-icons";
import {
  ComposeEditor,
  ComposeEditorBody,
  ComposeEditorToolbar,
} from "@quieter/app/features/compose/components/compose-editor";
import type { ComposeEditorHandle } from "@quieter/app/features/compose/components/compose-editor";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import {
  ComposerEditorFrame,
  ComposerFieldGroup,
  ComposerFieldRow,
} from "@quieter/ui/composer-chrome";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Field, FieldControl, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@quieter/ui/popover";
import { toast } from "@quieter/ui/toast";
import { ToolbarButton } from "@quieter/ui/toolbar";
import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";

export type SnippetBody = { html: string; text: string };

// Legacy snippets are plain text. Blank lines become paragraphs and single
// line breaks stay breaks, matching how plain snippets were inserted.
export const getSnippetEditorHtml = (snippet: {
  bodyHtml?: string | null;
  bodyText: string;
}) =>
  snippet.bodyHtml ??
  snippet.bodyText
    .replaceAll(/\r\n?/gu, "\n")
    .split(/\n{2,}/u)
    .map(
      (paragraph) =>
        `<p>${paragraph
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replaceAll("\n", "<br>")}</p>`
    )
    .join("");

const contextFields = [
  { key: "sender.name", label: "Sender name" },
  { key: "sender.email", label: "Sender email" },
  { key: "recipient.name", label: "Recipient name" },
  { key: "recipient.email", label: "Recipient email" },
] as const;

const SnippetFieldMenu = ({
  disabled,
  onInsert,
}: {
  disabled: boolean;
  onInsert: (marker: string) => void;
}) => {
  const inputId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const customKey = customName
    .trim()
    .split(/[^A-Za-z0-9]+/u)
    .filter(Boolean)
    .map((word, index) =>
      index === 0
        ? word.toLowerCase()
        : `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`
    )
    .join("")
    .slice(0, 64);
  const insertCustom = () => {
    if (!/^[A-Za-z]/u.test(customKey)) {
      toast.error("Start the field name with a letter.");
      return;
    }
    setCustomOpen(false);
    setCustomName("");
    onInsert(`{{?${customKey}}}`);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={disabled}
          ref={triggerRef}
          render={<ToolbarButton type="button" />}
        >
          <Icon icon={BracesIcon} />
          Insert field
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top">
          {contextFields.map((field) => (
            <DropdownMenuItem
              key={field.key}
              onSelect={() => {
                onInsert(`{{@${field.key}}}`);
              }}
            >
              {field.label}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              setCustomOpen(true);
            }}
          >
            Fill in before sending…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Popover
        onOpenChange={(open) => {
          setCustomOpen(open);
        }}
        open={customOpen}
      >
        <PopoverContent align="end" anchor={triggerRef} side="top" size="sm">
          <div className="space-y-4">
            <div>
              <PopoverTitle>Add a fill-in field</PopoverTitle>
              <PopoverDescription>
                The message can’t be sent until this is filled in.
              </PopoverDescription>
            </div>
            <Field>
              <FieldLabel htmlFor={inputId} size="caption">
                Field name
              </FieldLabel>
              <Input
                id={inputId}
                maxLength={64}
                onChange={(event) => {
                  setCustomName(event.currentTarget.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    insertCustom();
                  }
                }}
                placeholder="Order number"
                value={customName}
              />
            </Field>
            <ActionFooter>
              <Button
                onClick={() => {
                  setCustomOpen(false);
                }}
                size="field"
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                disabled={!customKey}
                onClick={insertCustom}
                size="field"
                type="button"
              >
                Insert
              </Button>
            </ActionFooter>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
};

/** Name and formatted body of a snippet, shared by the snippet workspace and the composer's save dialog. */
export const SnippetEditor = ({
  autoFocusName = false,
  density = "comfortable",
  disabled = false,
  html,
  leading,
  name,
  notice,
  onBodyChange,
  onNameChange,
  trailing,
}: {
  autoFocusName?: boolean;
  density?: "comfortable" | "compact";
  disabled?: boolean;
  html: string;
  leading?: ReactNode;
  name: string;
  notice?: ReactNode;
  onBodyChange: (body: SnippetBody) => void;
  onNameChange: (name: string) => void;
  trailing?: ReactNode;
}) => {
  const editorRef = useRef<ComposeEditorHandle>(null);

  return (
    <ComposeEditor
      density={density}
      disabled={disabled}
      html={html}
      onChange={({ html: nextHtml, text }) => {
        // Nested list blocks each add a separator; plain-text readers need at most one blank line.
        onBodyChange({
          html: nextHtml,
          text: text.replaceAll(/\n{3,}/gu, "\n\n"),
        });
      }}
      placeholder="Write a snippet, or type / for formatting…"
      ref={editorRef}
    >
      <ComposerEditorFrame className="@container">
        <ComposerFieldGroup bare>
          <ComposerFieldRow label="Name">
            <FieldControl
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- A new snippet starts by naming it.
              autoFocus={autoFocusName}
              chrome="composer"
              disabled={disabled}
              maxLength={120}
              onChange={(event) => {
                onNameChange(event.currentTarget.value);
              }}
              placeholder="Snippet name"
              required
              value={name}
            />
          </ComposerFieldRow>
        </ComposerFieldGroup>
        {notice}
        <ComposeEditorBody chrome="seamless" className="flex-1" />
        <ComposeEditorToolbar
          chrome="footer"
          leading={leading}
          trailing={
            <>
              <SnippetFieldMenu
                disabled={disabled}
                onInsert={(marker) => {
                  editorRef.current?.insertHtml(marker);
                }}
              />
              {trailing}
            </>
          }
        />
      </ComposerEditorFrame>
    </ComposeEditor>
  );
};
