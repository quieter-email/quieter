"use client";

import {
  AiMicIcon,
  ArrowTurnBackwardIcon,
  ArrowTurnForwardIcon,
  CalendarAdd01Icon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  Link01Icon,
  MoreHorizontalIcon,
  QuoteUpIcon,
  NoteIcon,
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "@hugeicons/core-free-icons";
import { mailFeatures } from "@quieter/app/env";
import {
  getComposeDocumentText,
  getComposeTextFromHtml,
} from "@quieter/app/features/compose/domain/compose-action-quote";
import {
  buildComposeCommands,
  insertComposeSnippet,
} from "@quieter/app/features/compose/domain/compose-commands";
import type { ComposeSnippetContent } from "@quieter/app/features/compose/domain/compose-commands";
import { normalizeComposeBodyHtml } from "@quieter/app/features/compose/domain/draft";
import { SlashCommands } from "@quieter/app/features/compose/domain/slash-commands";
import { hasOpenBlockingOverlay } from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { useExternalImagesPreference } from "@quieter/app/features/settings/domain/external-images-setting";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { ComposerDictationControl } from "@quieter/ui/composer-chrome";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@quieter/ui/field";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@quieter/ui/popover";
import { toast } from "@quieter/ui/toast";
import {
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
} from "@quieter/ui/toolbar";
import { createNodeFromContent, getHTMLFromFragment } from "@tiptap/core";
import type { Editor, Range } from "@tiptap/core";
import { FileHandler } from "@tiptap/extension-file-handler";
import { Link } from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Underline } from "@tiptap/extension-underline";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { StarterKit } from "@tiptap/starter-kit";
import { AnimatePresence, LazyMotion, domAnimation } from "motion/react";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";
import { createPortal } from "react-dom";

import { ComposeImage } from "../domain/compose-image";
import {
  ComposeQuote,
  hiddenQuoteKey,
} from "../domain/compose-quote-extension";
import {
  isSnippetFieldSelected,
  resolveSnippetDocument,
  snippetFieldsKey,
  selectNextSnippetField,
  SnippetFields,
} from "../domain/inline-snippet-fields";

const EMPTY_SNIPPETS: NonNullable<ComposeEditorProps["snippets"]> = [];

type ComposeEditorProps = {
  children: ReactNode;
  html: string;
  density?: "comfortable" | "compact";
  disabled?: boolean;
  onChange: (payload: { html: string; text: string }) => void;
  onBlur?: () => void;
  onReadyChange?: (ready: boolean) => void;
  onInlineImageFiles?: (files: File[]) => void | Promise<void>;
  placeholder?: string;
  quotedContentHidden?: boolean;
  snippets?: (ComposeSnippetContent & { id: string; name: string })[];
  snippetStatus?: string;
  onCreateSnippet?: (content: ComposeSnippetContent) => void;
  onManageSnippets?: () => void;
  onSlashMenuOpenChange?: (open: boolean) => void;
  snippetContext?: SnippetContextValues;
  onRecordingStart?: () => void;
  onRecordingStop?: () => void;
  onRecordingCancel?: () => void;
  recordingAnalyser?: AnalyserNode | null;
  recording?: boolean;
  recordingStarting?: boolean;
  recordingSupported?: boolean;
  transcribing?: boolean;
  ref?: Ref<ComposeEditorHandle>;
};

export type ComposeEditorHandle = {
  focus: () => void;
  takeReplyInput: (field: HTMLTextAreaElement) => void;
  focusFirstSnippetField: () => boolean;
  normalizeHtml: (html: string) => string;
  getTextFromHtml: (html: string) => string;
  resolveSnippetBody: (
    html: string,
    context: SnippetContextValues,
    mode: "draft" | "send"
  ) => { bodyHtml: string; bodyText: string } | null;
  insertHtml: (html: string) => void;
  insertAuthoredHtml: (html: string) => boolean;
};

type ComposeEditorContextValue = {
  density: NonNullable<ComposeEditorProps["density"]>;
  disabled: boolean;
  editor: Editor | null;
  openLink: (kind: "booking" | "web") => void;
  insertSnippet: (source: ComposeSnippetContent) => void;
  snippets: NonNullable<ComposeEditorProps["snippets"]>;
  snippetStatus?: string;
  onManageSnippets?: () => void;
  onCreateSnippet?: ComposeEditorProps["onCreateSnippet"];
  placeholder: string;
  onRecordingStart?: () => void;
  onRecordingStop?: () => void;
  onRecordingCancel?: () => void;
  recordingAnalyser: AnalyserNode | null;
  recording: boolean;
  recordingStarting: boolean;
  recordingSupported: boolean;
  transcribing: boolean;
};

const ComposeEditorContext = createContext<ComposeEditorContextValue | null>(
  null
);

const useComposeEditor = () => {
  const value = use(ComposeEditorContext);
  if (!value) {
    throw new Error("Compose editor components must be inside ComposeEditor.");
  }
  return value;
};

export const ComposeEditor = ({
  children,
  density = "comfortable",
  disabled,
  html,
  onBlur,
  onChange,
  onReadyChange,
  onInlineImageFiles,
  placeholder = "Write your message, or type / for commands…",
  quotedContentHidden = false,
  snippets = EMPTY_SNIPPETS,
  snippetStatus,
  onCreateSnippet,
  onManageSnippets,
  onSlashMenuOpenChange,
  snippetContext,
  onRecordingStart,
  onRecordingStop,
  onRecordingCancel,
  recordingAnalyser = null,
  recording = false,
  recordingStarting = false,
  recordingSupported = false,
  transcribing = false,
  ref,
}: ComposeEditorProps) => {
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [selectionMenuHost, setSelectionMenuHost] =
    useState<HTMLDivElement | null>(null);
  const linkInputId = useId();
  const [link, setLink] = useState<{
    kind: "booking" | "web";
    range: Range;
  } | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState("");
  const commandOptions = useRef({
    onCreateSnippet,
    onManageSnippets,
    onSlashMenuOpenChange,
    snippetStatus,
    snippets,
  });
  useEffect(() => {
    commandOptions.current = {
      onCreateSnippet,
      onManageSnippets,
      onSlashMenuOpenChange,
      snippetStatus,
      snippets,
    };
  }, [
    snippets,
    snippetStatus,
    onCreateSnippet,
    onManageSnippets,
    onSlashMenuOpenChange,
  ]);
  const insertSnippet = useCallback(
    (target: Editor, range: Range, source: ComposeSnippetContent) => {
      insertComposeSnippet(target, range, source);
      selectNextSnippetField(target, range.from, target.state.selection.from);
    },
    []
  );
  const externalImages = useExternalImagesPreference();
  const editor = useEditor({
    autofocus: false,
    content: html.trim(),
    editable:
      disabled !== true && !recording && !recordingStarting && !transcribing,
    editorProps: {
      attributes: {
        "aria-label": "Message body",
        "aria-multiline": "true",
        class:
          "min-h-full bg-transparent text-body text-fg outline-none [&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 [&_.is-editor-empty:first-child::before]:text-muted-fg [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_a]:text-fg [&_a]:underline [&_blockquote]:my-3 [&_blockquote]:border-l [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-fg [&_img]:my-3 [&_img]:max-h-48 [&_img]:max-w-full [&_img]:rounded-md [&_img]:object-contain [&_li]:my-0.5 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-0 [&_p+p]:mt-2 [&_s]:text-muted-fg [&_strong]:font-semibold [&_u]:underline [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5",
        "data-compose-body": "",
      },
      // Tiptap's default plain-text serializer reads the original selection, bypassing transformCopied.
      clipboardTextSerializer: (slice, view) => {
        const doc = view.state.schema.topNodeType.create(null, slice.content);
        return getComposeDocumentText(resolveSnippetDocument(doc, {}, "draft"));
      },
    },
    extensions: [
      ComposeQuote,
      StarterKit.configure({
        heading: false,
        link: false,
        underline: false,
      }),
      SnippetFields,
      // oxlint-disable-next-line react/refs -- Tiptap invokes suggestion callbacks after render, when command options and input refs are current.
      SlashCommands.configure({
        getItems: (query, currentEditor) =>
          buildComposeCommands({
            editor: currentEditor,
            onCreateSnippet: commandOptions.current.onCreateSnippet,
            onInsertImage: onInlineImageFiles
              ? () => imageInputRef.current?.click()
              : undefined,
            onInsertLink: (range) => {
              setLinkUrl("");
              setLinkError("");
              setLink({ kind: "web", range });
            },
            onInsertSnippet: insertSnippet,
            onManageSnippets: commandOptions.current.onManageSnippets,
            query,
            snippets: commandOptions.current.snippets,
          }),
        getStatus: () => commandOptions.current.snippetStatus,
        onOpenChange: (open) =>
          commandOptions.current.onSlashMenuOpenChange?.(open),
      }),
      Underline,
      Link.configure({
        autolink: true,
        defaultProtocol: "https",
        openOnClick: true,
      }),
      Placeholder.configure({ placeholder }),
      ...(onInlineImageFiles
        ? [
            ComposeImage.configure({
              allowBase64: true,
              inline: false,
              readExternalImagesEnabled: externalImages.read,
              subscribeToExternalImagesEnabled: externalImages.subscribe,
            }),
            FileHandler.configure({
              onDrop: (_editor, files) => {
                const imageFiles = files.filter((file) =>
                  file.type.startsWith("image/")
                );
                void onInlineImageFiles(imageFiles);
              },
              onPaste: (_editor, files) => {
                const imageFiles = files.filter((file) =>
                  file.type.startsWith("image/")
                );
                void onInlineImageFiles(imageFiles);
              },
            }),
          ]
        : []),
    ],
    immediatelyRender: false,
    onBlur: () => onBlur?.(),
    onUpdate: ({ editor: updatedEditor }) => {
      onChange({
        html: updatedEditor.getHTML(),
        text: getComposeDocumentText(updatedEditor.state.doc),
      });
    },
  });

  useLayoutEffect(() => {
    if (editor && snippetContext) {
      editor.view.dispatch(
        editor.state.tr
          .setMeta(snippetFieldsKey, snippetContext)
          .setMeta("skipTrailingNode", true)
      );
    }
  }, [editor, snippetContext]);

  useImperativeHandle(ref, () => ({
    focus: () => {
      editor?.commands.focus();
    },
    focusFirstSnippetField: () => {
      if (editor?.isEditable !== true) {
        return false;
      }
      if (!selectNextSnippetField(editor, 0)) {
        editor.commands.focus();
      }
      return true;
    },
    getTextFromHtml: (value) => {
      if (!editor) {
        return (
          new DOMParser().parseFromString(value, "text/html").body
            .textContent ?? ""
        );
      }
      return getComposeTextFromHtml(value, editor.schema);
    },
    insertAuthoredHtml: (nextHtml) => {
      if (
        !editor ||
        editor.isDestroyed ||
        (!editor.isEditable && (!transcribing || disabled === true))
      ) {
        return false;
      }
      const { doc } = editor.state;
      let position = doc.content.size;
      doc.descendants((node, offset) => {
        if (
          node.type.name === "blockquote" ||
          typeof node.attrs["data-compose-quote"] === "string"
        ) {
          position = Math.min(position, offset);
          return false;
        }
        return true;
      });
      const first = doc.firstChild;
      if (
        first?.type.name === "paragraph" &&
        first.content.size === 0 &&
        position === first.nodeSize
      ) {
        // Inserting inside the empty seed lets Tiptap replace it instead of leaving a blank line.
        position = 1;
      }
      return editor.chain().focus().insertContentAt(position, nextHtml).run();
    },
    insertHtml: (nextHtml) => {
      editor?.chain().focus().insertContent(nextHtml).run();
    },
    normalizeHtml: (value) => {
      if (!editor) {
        return value;
      }
      const content = createNodeFromContent(value, editor.schema);
      return getHTMLFromFragment(
        "type" in content ? content.content : content,
        editor.schema
      );
    },
    resolveSnippetBody: (bodyHtml, context, mode) => {
      if (!editor) {
        return null;
      }
      const source = createNodeFromContent(bodyHtml, editor.schema, {
        slice: false,
      });
      if (!("type" in source)) {
        return null;
      }
      const resolved = resolveSnippetDocument(source, context, mode);
      if (resolved === source) {
        return null;
      }
      return {
        bodyHtml: getHTMLFromFragment(resolved.content, editor.schema),
        bodyText: getComposeDocumentText(resolved),
      };
    },
    takeReplyInput: (field) => {
      if (editor?.isEditable !== true) {
        return;
      }
      if (field.value) {
        editor.view.pasteText(field.value);
      }
      // Tiptap's focus command waits for the next frame, leaving shortcuts active.
      if (document.activeElement === field && !hasOpenBlockingOverlay()) {
        editor.view.focus();
      }
    },
  }));

  // Tiptap's useEditor with default deps merges options but preserves `editable`; toggling
  // `disabled` must call setEditable so the instance matches without recreating the editor.
  useEffect(() => {
    if (!editor) {
      return;
    }
    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent
    editor.setEditable(
      disabled !== true && !recording && !recordingStarting && !transcribing,
      false
    );
  }, [disabled, editor, recording, recordingStarting, transcribing]);

  useEffect(() => {
    if (!editor) {
      return;
    }

    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent
    const currentHtml = editor.getHTML();
    if (currentHtml === html) {
      return;
    }
    const current = normalizeComposeBodyHtml(currentHtml);
    const next = normalizeComposeBodyHtml(html);

    if (current === next) {
      return;
    }
    editor.commands.setContent(next || "<p></p>", { emitUpdate: false });
  }, [editor, html]);

  useEffect(() => {
    if (
      !editor ||
      hiddenQuoteKey.getState(editor.state) === quotedContentHidden
    ) {
      return;
    }
    editor.view.dispatch(
      editor.state.tr
        .setMeta(hiddenQuoteKey, quotedContentHidden)
        .setMeta("skipTrailingNode", true)
    );
  }, [editor, quotedContentHidden]);

  useEffect((): (() => void) | undefined => {
    if (!editor || !onReadyChange) {
      return undefined;
    }
    const handleCreate = () => {
      onReadyChange(true);
    };
    editor.on("create", handleCreate);
    if (editor.isInitialized) {
      handleCreate();
    }
    return () => {
      editor.off("create", handleCreate);
      onReadyChange(false);
    };
  }, [editor, onReadyChange]);

  const contextValue = useMemo(
    () => ({
      density,
      disabled: disabled === true,
      editor,
      insertSnippet: (source: ComposeSnippetContent) => {
        if (editor?.isEditable === true) {
          insertSnippet(editor, editor.state.selection, source);
        }
      },
      onCreateSnippet,
      onManageSnippets,
      onRecordingCancel,
      onRecordingStart,
      onRecordingStop,
      openLink: (kind: "booking" | "web") => {
        if (editor?.isEditable === true) {
          const { from, to } = editor.state.selection;
          setLinkUrl("");
          setLinkError("");
          setLink({ kind, range: { from, to } });
        }
      },
      placeholder,
      recording,
      recordingAnalyser,
      recordingStarting,
      recordingSupported,
      snippetStatus,
      snippets,
      transcribing,
    }),
    [
      density,
      disabled,
      editor,
      insertSnippet,
      onCreateSnippet,
      onManageSnippets,
      snippets,
      snippetStatus,
      onRecordingStart,
      onRecordingStop,
      onRecordingCancel,
      recordingAnalyser,
      recording,
      recordingStarting,
      recordingSupported,
      placeholder,
      setLink,
      setLinkError,
      setLinkUrl,
      transcribing,
    ]
  );

  const bookingLink = link?.kind === "booking";
  const restoreLinkRange = (range: Range) => {
    if (editor?.isEditable === true) {
      const { size } = editor.state.doc.content;
      editor
        .chain()
        .focus()
        .setTextSelection({
          from: Math.min(range.from, size),
          to: Math.min(range.to, size),
        })
        .run();
    }
  };
  // Anchored to the text the link will cover, so the draft stays in view.
  const linkAnchor = useMemo(() => {
    if (!link || !editor) {
      return null;
    }
    return {
      contextElement: editor.view.dom,
      getBoundingClientRect: () => {
        const { size } = editor.state.doc.content;
        const start = editor.view.coordsAtPos(Math.min(link.range.from, size));
        const end = editor.view.coordsAtPos(Math.min(link.range.to, size));
        const singleLine = Math.abs(end.top - start.top) < 1;
        return new DOMRect(
          start.left,
          start.top,
          singleLine ? Math.max(end.right - start.left, 0) : 0,
          start.bottom - start.top
        );
      },
    };
  }, [editor, link]);
  const insertLink = () => {
    if (!link || editor?.isEditable !== true || !linkUrl.trim()) {
      return;
    }
    const url = URL.parse(linkUrl.trim());
    if (bookingLink) {
      if (
        !url ||
        url.protocol !== "https:" ||
        !(url.hostname === "cal.com" || url.hostname.endsWith(".cal.com")) ||
        url.username ||
        url.password ||
        url.port ||
        url.pathname === "/"
      ) {
        setLinkError("Enter an HTTPS booking link from Cal.com.");
        return;
      }
    } else if (!url || !["https:", "http:", "mailto:"].includes(url.protocol)) {
      toast.error("Use a web or email address for links.");
      return;
    }
    const chain = editor.chain().focus();
    const { from, to } = link.range;
    const inserted =
      from === to
        ? chain
            .insertContentAt(link.range, {
              marks: [{ attrs: { href: url.href }, type: "link" }],
              text: bookingLink ? "Book a time" : url.href,
              type: "text",
            })
            .run()
        : chain.setTextSelection(link.range).setLink({ href: url.href }).run();
    if (inserted) {
      setLink(null);
    }
  };

  return (
    <ComposeEditorContext value={contextValue}>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {/* Tiptap treats the menu's entire parent as inside the toolbar on blur. */}
      {editor &&
        createPortal(<div ref={setSelectionMenuHost} />, document.body)}
      {editor &&
      selectionMenuHost &&
      disabled !== true &&
      !recording &&
      !transcribing ? (
        <BubbleMenu
          editor={editor}
          appendTo={selectionMenuHost}
          className="z-50"
          options={{ offset: 6, placement: "top", shift: { padding: 8 } }}
          // Matches the default visibility check, except that a selected snippet placeholder keeps nearby text visible.
          shouldShow={({ element, from, state, to, view }) =>
            (view.hasFocus() ||
              element.contains(window.document.activeElement)) &&
            editor.isEditable &&
            !state.selection.empty &&
            !(
              state.selection instanceof TextSelection &&
              state.doc.textBetween(from, to).length === 0
            ) &&
            !isSnippetFieldSelected(state)
          }
          updateDelay={0}
        >
          {/* oxlint-disable-next-line no-use-before-define -- The toolbar renders after module initialization. */}
          <ComposeEditorToolbar chrome="selection" />
        </BubbleMenu>
      ) : null}
      {onInlineImageFiles ? (
        <input
          accept="image/*"
          aria-label="Insert image"
          className="hidden"
          multiple
          onChange={(event) => {
            void onInlineImageFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = "";
          }}
          ref={imageInputRef}
          type="file"
        />
      ) : null}
      <Popover
        onOpenChange={(open, details) => {
          if (open) {
            return;
          }
          // Escape and Cancel return to the text; an outside press already moved focus elsewhere.
          if (link && details.reason !== "outside-press") {
            restoreLinkRange(link.range);
          }
          setLink(null);
        }}
        open={link !== null}
      >
        <PopoverContent
          align="start"
          anchor={linkAnchor}
          finalFocus={false}
          size="sm"
        >
          <div className="space-y-4">
            <div>
              <PopoverTitle>
                {bookingLink ? "Insert a booking link" : "Insert a link"}
              </PopoverTitle>
              {bookingLink ? (
                <PopoverDescription>
                  Paste an existing Cal.com link so recipients can choose a
                  time.
                </PopoverDescription>
              ) : null}
            </div>
            <Field invalid={linkError !== ""}>
              <FieldLabel htmlFor={linkInputId} size="caption">
                {bookingLink ? "Cal.com link" : "Address"}
              </FieldLabel>
              <Input
                aria-describedby={
                  linkError ? `${linkInputId}-error` : undefined
                }
                aria-invalid={linkError !== ""}
                id={linkInputId}
                inputMode="url"
                onChange={(event) => {
                  setLinkUrl(event.currentTarget.value);
                  setLinkError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.stopPropagation();
                    insertLink();
                  }
                }}
                placeholder={
                  bookingLink
                    ? "https://cal.com/you/intro"
                    : "https://example.com"
                }
                value={linkUrl}
              />
              {linkError ? (
                <FieldError id={`${linkInputId}-error`} match>
                  {linkError}
                </FieldError>
              ) : null}
            </Field>
            <ActionFooter>
              <Button
                onClick={() => {
                  if (link) {
                    restoreLinkRange(link.range);
                  }
                  setLink(null);
                }}
                size="field"
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
              <Button
                disabled={!linkUrl.trim()}
                onClick={insertLink}
                size="field"
                type="button"
              >
                Insert
              </Button>
            </ActionFooter>
          </div>
        </PopoverContent>
      </Popover>
    </ComposeEditorContext>
  );
};

export const ComposeEditorBody = ({
  chrome = "default",
  className,
  invalid = false,
}: {
  /**
   * `seamless` drops the card so the body can sit inside the
   * composer sheet as one continuous surface.
   */
  chrome?: "default" | "seamless" | "message";
  className?: string;
  invalid?: boolean;
}) => {
  const { density, disabled, editor, placeholder } = useComposeEditor();
  let editorBody: ReactNode;

  if (editor) {
    editorBody = (
      <EditorContent
        className={cn(
          "focus-field focus-inset overflow-y-auto rounded-md p-4 [&>.ProseMirror]:min-h-full",
          {
            "absolute inset-0":
              density === "comfortable" && chrome !== "message",
            "flex grow flex-col overflow-visible [&>.ProseMirror]:grow":
              chrome === "message",
            "mx-2 my-1 px-2 py-2.5 [&>.ProseMirror]:leading-6 [&>.ProseMirror_p+p]:mt-3":
              chrome === "message" && density === "compact",
            "px-1.5 pt-6 pb-4 [&>.ProseMirror]:leading-6 [&>.ProseMirror_p+p]:mt-4":
              chrome === "message" && density === "comfortable",
          }
        )}
        editor={editor}
      />
    );
  } else {
    editorBody = (
      <div
        aria-hidden
        className={cn("h-full p-4 text-muted-fg", {
          "min-h-28": chrome !== "message" && density === "compact",
          "min-h-48": density === "comfortable",
        })}
      >
        {placeholder}
      </div>
    );
  }

  return (
    <div
      aria-invalid={invalid || undefined}
      className={cn(
        "relative min-h-20 w-full overflow-hidden rounded-md border border-transparent bg-control text-body text-fg transition-colors duration-150 ease-out",
        {
          "aria-invalid:border-destructive aria-invalid:focus-within:border-destructive":
            chrome === "default",
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Only explicit expansion sets a new minimum height. Typing still reflows immediately.
          "flex min-h-0 flex-col duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-safe:transition-[min-height]":
            chrome === "message",
          "min-h-0": chrome === "seamless" && density === "comfortable",
          "min-h-28": chrome !== "message" && density === "compact",
          "rounded-none border-0 bg-transparent shadow-none":
            chrome !== "default",
        },
        className,
        {
          "pointer-events-none opacity-50": disabled,
        }
      )}
    >
      {editorBody}
    </div>
  );
};

const ComposeEditorDictationButton = () => {
  const {
    disabled,
    onRecordingStart,
    onRecordingStop,
    onRecordingCancel,
    recordingAnalyser,
    recording,
    recordingStarting,
    recordingSupported,
    transcribing,
  } = useComposeEditor();
  const label = recordingSupported
    ? "Dictate (AI transcription and cleanup use credits)"
    : "Recording unavailable";

  if (
    (recording || recordingStarting || transcribing) &&
    onRecordingCancel &&
    onRecordingStop
  ) {
    return (
      <ComposerDictationControl
        disabled={disabled}
        onCancel={onRecordingCancel}
        onFinish={onRecordingStop}
        state={
          recording
            ? { analyser: recordingAnalyser, phase: "recording" }
            : { phase: recordingStarting ? "starting" : "transcribing" }
        }
      />
    );
  }

  return (
    <IconButtonTooltip label={label}>
      <ToolbarButton
        aria-label={label}
        disabled={
          disabled || recordingStarting || transcribing || !recordingSupported
        }
        onClick={onRecordingStart}
        onMouseDown={(event) => {
          event.preventDefault();
        }}
        size="icon-sm"
        type="button"
      >
        <Icon icon={AiMicIcon} />
      </ToolbarButton>
    </IconButtonTooltip>
  );
};

export const ComposeEditorToolbar = ({
  chrome = "default",
  className,
  leading,
  trailing,
  more,
}: {
  /** `footer` seats the toolbar as the composer sheet's own band, not a floating bar. */
  chrome?: "default" | "footer" | "selection" | "message";
  more?: ReactNode;
  className?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}) => {
  const {
    density,
    disabled,
    editor,
    insertSnippet,
    onCreateSnippet,
    onManageSnippets,
    openLink,
    snippets,
    snippetStatus,
  } = useComposeEditor();
  const [formatting, setFormatting] = useState(density === "comfortable");
  const [moreOpen, setMoreOpen] = useState(false);
  const toolbarState = useEditorState({
    editor,
    selector: ({ editor: currentEditor }) => ({
      blockquoteActive: currentEditor?.isActive("blockquote") === true,
      boldActive: currentEditor?.isActive("bold") === true,
      bulletListActive: currentEditor?.isActive("bulletList") === true,
      canBlockquote:
        currentEditor?.can().chain().focus().toggleBlockquote().run() === true,
      canBold: currentEditor?.can().chain().focus().toggleBold().run() === true,
      canBulletList:
        currentEditor?.can().chain().focus().toggleBulletList().run() === true,
      canItalic:
        currentEditor?.can().chain().focus().toggleItalic().run() === true,
      canOrderedList:
        currentEditor?.can().chain().focus().toggleOrderedList().run() === true,
      canRedo: currentEditor?.can().chain().focus().redo().run() === true,
      canStrike:
        currentEditor?.can().chain().focus().toggleStrike().run() === true,
      canUnderline:
        currentEditor?.can().chain().focus().toggleUnderline().run() === true,
      canUndo: currentEditor?.can().chain().focus().undo().run() === true,
      italicActive: currentEditor?.isActive("italic") === true,
      orderedListActive: currentEditor?.isActive("orderedList") === true,
      selectedText: currentEditor
        ? currentEditor.state.doc.textBetween(
            currentEditor.state.selection.from,
            currentEditor.state.selection.to,
            "\n"
          )
        : "",
      strikeActive: currentEditor?.isActive("strike") === true,
      underlineActive: currentEditor?.isActive("underline") === true,
    }),
  });

  const formatActions = [
    {
      active: toolbarState?.boldActive === true,
      disabled: toolbarState?.canBold !== true,
      icon: TextBoldIcon,
      id: "bold",
      label: "Bold",
      onClick: () => editor?.chain().focus().toggleBold().run(),
    },
    {
      active: toolbarState?.italicActive === true,
      disabled: toolbarState?.canItalic !== true,
      icon: TextItalicIcon,
      id: "italic",
      label: "Italic",
      onClick: () => editor?.chain().focus().toggleItalic().run(),
    },
    {
      active: toolbarState?.underlineActive === true,
      disabled: toolbarState?.canUnderline !== true,
      icon: TextUnderlineIcon,
      id: "underline",
      label: "Underline",
      onClick: () => editor?.chain().focus().toggleUnderline().run(),
    },
    {
      active: toolbarState?.strikeActive === true,
      disabled: toolbarState?.canStrike !== true,
      icon: TextStrikethroughIcon,
      id: "strike",
      label: "Strikethrough",
      onClick: () => editor?.chain().focus().toggleStrike().run(),
    },
    {
      active: false,
      disabled: editor?.isEditable !== true,
      icon: Link01Icon,
      id: "link",
      label: "Insert link",
      onClick: () => {
        openLink("web");
      },
    },
    {
      active: toolbarState?.bulletListActive === true,
      disabled: toolbarState?.canBulletList !== true,
      icon: LeftToRightListBulletIcon,
      id: "bullet-list",
      label: "Bullet list",
      onClick: () => editor?.chain().focus().toggleBulletList().run(),
    },
    {
      active: toolbarState?.orderedListActive === true,
      disabled: toolbarState?.canOrderedList !== true,
      icon: LeftToRightListNumberIcon,
      id: "ordered-list",
      label: "Ordered list",
      onClick: () => editor?.chain().focus().toggleOrderedList().run(),
    },
    {
      active: toolbarState?.blockquoteActive === true,
      disabled: toolbarState?.canBlockquote !== true,
      icon: QuoteUpIcon,
      id: "quote",
      label: "Quote",
      onClick: () => editor?.chain().focus().toggleBlockquote().run(),
    },
  ] as const;

  const extraFormats = new Set(["underline", "ordered-list", "quote"]);
  const formattingControls = (
    <ToolbarGroup>
      {formatActions
        .filter((action) => {
          if (chrome === "selection") {
            return ["bold", "italic", "underline", "bullet-list"].includes(
              action.id
            );
          }
          if (chrome === "message") {
            return !extraFormats.has(action.id);
          }
          return action.id !== "link";
        })
        .map((action) => (
          <IconButtonTooltip key={action.id} label={action.label}>
            <ToolbarButton
              aria-label={action.label}
              aria-pressed={action.active}
              disabled={disabled || action.disabled}
              onClick={() => {
                action.onClick();
              }}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              size={
                chrome === "selection" || chrome === "message"
                  ? "icon-sm"
                  : "icon"
              }
              type="button"
              variant={action.active ? "selected" : undefined}
            >
              <Icon icon={action.icon} />
            </ToolbarButton>
          </IconButtonTooltip>
        ))}
    </ToolbarGroup>
  );

  const historyControls = (
    <ToolbarGroup>
      <IconButtonTooltip label="Undo">
        <ToolbarButton
          aria-label="Undo"
          disabled={disabled || toolbarState?.canUndo !== true}
          onClick={() => {
            editor?.chain().focus().undo().run();
          }}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          size={chrome === "message" ? "icon-sm" : "icon"}
          type="button"
        >
          <Icon icon={ArrowTurnBackwardIcon} />
        </ToolbarButton>
      </IconButtonTooltip>
      <IconButtonTooltip label="Redo">
        <ToolbarButton
          aria-label="Redo"
          disabled={disabled || toolbarState?.canRedo !== true}
          onClick={() => {
            editor?.chain().focus().redo().run();
          }}
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          size={chrome === "message" ? "icon-sm" : "icon"}
          type="button"
        >
          <Icon icon={ArrowTurnForwardIcon} />
        </ToolbarButton>
      </IconButtonTooltip>
    </ToolbarGroup>
  );

  if (chrome === "message") {
    return (
      <div
        className={cn("flex shrink-0 flex-col", {
          "pt-4": density === "comfortable",
          "px-4 pb-4": density === "compact",
        })}
      >
        <LazyMotion features={domAnimation} strict>
          <AnimatePresence initial={false}>
            {formatting ? (
              <MailLayoutRegion key="formatting">
                <div className="pb-3">
                  <Toolbar
                    aria-label="Formatting"
                    chrome="plain"
                    className="flex-wrap"
                  >
                    {historyControls}
                    <ToolbarSeparator />
                    {formattingControls}
                    <DropdownMenu>
                      <IconButtonTooltip label="More formatting">
                        <DropdownMenuTrigger
                          aria-label="More formatting"
                          render={
                            <ToolbarButton size="icon-sm" type="button" />
                          }
                        >
                          <Icon icon={MoreHorizontalIcon} />
                        </DropdownMenuTrigger>
                      </IconButtonTooltip>
                      <DropdownMenuContent
                        align="start"
                        side="top"
                        size="compact"
                      >
                        {formatActions
                          .filter(({ id }) => extraFormats.has(id))
                          .map((action) => (
                            <DropdownMenuItem
                              disabled={disabled || action.disabled}
                              key={action.id}
                              onSelect={() => {
                                action.onClick();
                              }}
                            >
                              <Icon icon={action.icon} />
                              {action.label}
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </Toolbar>
                </div>
              </MailLayoutRegion>
            ) : null}
          </AnimatePresence>
        </LazyMotion>
        <Toolbar
          aria-label="Message actions"
          chrome="plain"
          className="flex-wrap"
          onKeyDown={(event) => {
            if (
              event.key !== "Escape" ||
              !moreOpen ||
              event.defaultPrevented ||
              event.nativeEvent.isComposing ||
              hasOpenBlockingOverlay()
            ) {
              return;
            }
            event.preventDefault();
            event.stopPropagation();
            setMoreOpen(false);
            event.currentTarget
              .querySelector<HTMLButtonElement>("[data-compose-more-actions]")
              ?.focus();
          }}
        >
          <IconButtonTooltip label="Formatting">
            <ToolbarButton
              aria-label="Formatting"
              aria-pressed={formatting}
              onClick={() => {
                setFormatting(!formatting);
              }}
              size="icon-sm"
              type="button"
              variant={formatting ? "selected" : "default"}
            >
              Aa
            </ToolbarButton>
          </IconButtonTooltip>
          {leading}
          <DropdownMenu>
            <IconButtonTooltip label="Snippets">
              <DropdownMenuTrigger
                aria-label="Snippets"
                disabled={disabled || editor?.isEditable !== true}
                render={<ToolbarButton size="icon-sm" type="button" />}
              >
                <Icon icon={NoteIcon} />
              </DropdownMenuTrigger>
            </IconButtonTooltip>
            <DropdownMenuContent align="start" side="top">
              {snippets.length === 0 ? (
                <DropdownMenuItem disabled>
                  {snippetStatus ?? "No snippets yet"}
                </DropdownMenuItem>
              ) : null}
              {snippets.map((snippet) => (
                <DropdownMenuItem
                  key={snippet.id}
                  onSelect={() => {
                    insertSnippet(snippet);
                  }}
                >
                  <span className="truncate">{snippet.name}</span>
                </DropdownMenuItem>
              ))}
              {onCreateSnippet ? (
                <DropdownMenuItem
                  onSelect={() => {
                    onCreateSnippet({ bodyText: "" });
                  }}
                >
                  New snippet
                </DropdownMenuItem>
              ) : null}
              {onManageSnippets ? (
                <DropdownMenuItem
                  onSelect={onManageSnippets}
                  variant="subtle-link"
                >
                  Manage snippets
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
          {mailFeatures.assistant && <ComposeEditorDictationButton />}
          <IconButtonTooltip label="More actions">
            <ToolbarButton
              aria-label="More actions"
              aria-expanded={moreOpen}
              data-compose-more-actions=""
              onClick={() => {
                setMoreOpen(!moreOpen);
              }}
              size="icon-sm"
              type="button"
              variant={moreOpen ? "selected" : "default"}
            >
              <Icon icon={MoreHorizontalIcon} />
            </ToolbarButton>
          </IconButtonTooltip>
          <LazyMotion features={domAnimation} strict>
            <AnimatePresence initial={false}>
              {moreOpen ? (
                <MailLayoutRegion key="actions" axis="inline">
                  <div className="flex w-max items-center gap-1">
                    <IconButtonTooltip label="Insert booking link">
                      <ToolbarButton
                        aria-label="Insert booking link"
                        disabled={disabled || editor === null}
                        onClick={() => {
                          openLink("booking");
                        }}
                        type="button"
                        size="icon"
                      >
                        <Icon icon={CalendarAdd01Icon} />
                      </ToolbarButton>
                    </IconButtonTooltip>
                    {more}
                  </div>
                </MailLayoutRegion>
              ) : null}
            </AnimatePresence>
          </LazyMotion>
          {trailing}
        </Toolbar>
      </div>
    );
  }

  return (
    <Toolbar
      chrome={chrome === "footer" ? "inset" : "default"}
      size={chrome === "selection" ? "compact" : "default"}
      className={cn(
        "min-w-0 shrink-0",
        {
          "@max-2xl:flex-wrap": chrome === "footer",
          "w-full": chrome === "default",
        },
        className
      )}
    >
      {leading === undefined ? null : (
        <div className="flex shrink-0 items-center">{leading}</div>
      )}
      <div
        className={cn({
          contents: chrome !== "footer",
          "flex min-w-0 shrink-0 items-center @max-2xl:order-last @max-2xl:w-full @max-2xl:overflow-x-auto [&>*]:shrink-0":
            chrome === "footer",
        })}
      >
        {formattingControls}
        {chrome === "selection" ? null : (
          <ToolbarSeparator
            className={cn({ "@max-sm:hidden": chrome === "footer" })}
          />
        )}
        {chrome === "selection" ? null : historyControls}
        {onCreateSnippet && toolbarState?.selectedText.trim() ? (
          <IconButtonTooltip label="Save selected text as a snippet">
            <ToolbarButton
              aria-label="Save selected text as a snippet"
              disabled={disabled}
              size={chrome === "selection" ? "icon-sm" : "default"}
              onClick={() => {
                if (editor) {
                  onCreateSnippet({
                    bodyHtml: getHTMLFromFragment(
                      editor.state.selection.content().content,
                      editor.schema
                    ),
                    bodyText: toolbarState.selectedText,
                  });
                }
              }}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              type="button"
            >
              <Icon icon={NoteIcon} />
              {chrome === "selection" ? null : "Save snippet"}
            </ToolbarButton>
          </IconButtonTooltip>
        ) : null}
      </div>
      {trailing === undefined ? null : (
        <div className="-me-2.25 ml-auto flex min-w-0 items-center gap-1">
          {chrome === "footer" ? (
            <IconButtonTooltip label="Insert booking link">
              <ToolbarButton
                aria-label="Insert booking link"
                disabled={disabled || editor === null}
                onClick={() => {
                  openLink("booking");
                }}
                type="button"
                size="icon"
              >
                <Icon icon={CalendarAdd01Icon} />
              </ToolbarButton>
            </IconButtonTooltip>
          ) : null}
          {trailing}
        </div>
      )}
    </Toolbar>
  );
};
