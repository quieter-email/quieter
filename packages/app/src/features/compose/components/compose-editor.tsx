"use client";

import {
  AiMicIcon,
  ArrowTurnBackwardIcon,
  ArrowTurnForwardIcon,
  CalendarAdd01Icon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  QuoteUpIcon,
  NoteIcon,
  TextBoldIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
} from "@hugeicons/core-free-icons";
import { getComposeTextFromHtml } from "@quieter/app/features/compose/domain/compose-action-quote";
import {
  buildComposeCommands,
  insertComposeSnippet,
} from "@quieter/app/features/compose/domain/compose-commands";
import type { ComposeSnippetContent } from "@quieter/app/features/compose/domain/compose-commands";
import { normalizeComposeBodyHtml } from "@quieter/app/features/compose/domain/draft";
import { SlashCommands } from "@quieter/app/features/compose/domain/slash-commands";
import { useExternalImagesPreference } from "@quieter/app/features/settings/domain/external-images-setting";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import type { VisualEmailDocument } from "@quieter/mail/visual-email";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { ComposerDictationControl } from "@quieter/ui/composer-chrome";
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
import {
  createNodeFromContent,
  Extension,
  getHTMLFromFragment,
} from "@tiptap/core";
import type { Editor, Range } from "@tiptap/core";
import { FileHandler } from "@tiptap/extension-file-handler";
import { Link } from "@tiptap/extension-link";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Underline } from "@tiptap/extension-underline";
import { TextSelection } from "@tiptap/pm/state";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import { StarterKit } from "@tiptap/starter-kit";
import {
  createContext,
  use,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";

import { ComposeImage } from "../domain/compose-image";
import {
  isSnippetFieldSelected,
  selectNextSnippetField,
  SnippetFields,
} from "../domain/inline-snippet-fields";

const ComposeQuote = Extension.create({
  addGlobalAttributes() {
    return [
      {
        attributes: {
          "data-compose-quote": { default: null },
        },
        types: ["paragraph", "blockquote"],
      },
    ];
  },
  name: "composeQuote",
});

const EMPTY_SNIPPETS: NonNullable<ComposeEditorProps["snippets"]> = [];

type ComposeEditorProps = {
  children: ReactNode;
  html: string;
  document?: VisualEmailDocument | null;
  density?: "comfortable" | "compact";
  disabled?: boolean;
  onChange: (payload: { html: string; text: string }) => void;
  onBlur?: () => void;
  onReadyChange?: (ready: boolean) => void;
  onInlineImageFiles?: (files: File[]) => void | Promise<void>;
  placeholder?: string;
  snippets?: (ComposeSnippetContent & { id: string; name: string })[];
  snippetStatus?: string;
  onCreateSnippet?: (content: ComposeSnippetContent) => void;
  onManageSnippets?: () => void;
  onSlashMenuOpenChange?: (open: boolean) => void;
  getSnippetContext?: () => SnippetContextValues;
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
  focusFirstSnippetField: () => boolean;
  getDocument: () => unknown;
  normalizeHtml: (html: string) => string;
  getTextFromHtml: (html: string) => string;
  insertHtml: (html: string) => void;
  insertAuthoredHtml: (html: string) => boolean;
};

type ComposeEditorContextValue = {
  density: NonNullable<ComposeEditorProps["density"]>;
  disabled: boolean;
  editor: Editor | null;
  openBookingLink: () => void;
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
  document,
  html,
  onBlur,
  onChange,
  onReadyChange,
  onInlineImageFiles,
  placeholder = "Write your message, or type / for commands…",
  snippets = EMPTY_SNIPPETS,
  snippetStatus,
  onCreateSnippet,
  onManageSnippets,
  onSlashMenuOpenChange,
  getSnippetContext,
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
  const linkInputId = useId();
  const [link, setLink] = useState<{
    kind: "booking" | "web";
    range: Range;
  } | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [linkError, setLinkError] = useState("");
  const commandOptions = useRef({
    getSnippetContext,
    onCreateSnippet,
    onManageSnippets,
    onSlashMenuOpenChange,
    snippetStatus,
    snippets,
  });
  useEffect(() => {
    commandOptions.current = {
      getSnippetContext,
      onCreateSnippet,
      onManageSnippets,
      onSlashMenuOpenChange,
      snippetStatus,
      snippets,
    };
  }, [
    getSnippetContext,
    snippets,
    snippetStatus,
    onCreateSnippet,
    onManageSnippets,
    onSlashMenuOpenChange,
  ]);
  const externalImages = useExternalImagesPreference();
  const editor = useEditor({
    autofocus: false,
    content: document?.content ?? html.trim(),
    editable:
      disabled !== true && !recording && !recordingStarting && !transcribing,
    editorProps: {
      attributes: {
        class:
          "min-h-full bg-transparent text-body text-fg outline-none [&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 [&_.is-editor-empty:first-child::before]:text-muted-fg [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)] [&_a]:text-fg [&_a]:underline [&_blockquote]:my-3 [&_blockquote]:border-l [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-fg [&_img]:my-3 [&_img]:max-h-48 [&_img]:max-w-full [&_img]:rounded-md [&_img]:object-contain [&_li]:my-0.5 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-0 [&_p+p]:mt-2 [&_s]:text-muted-fg [&_strong]:font-semibold [&_u]:underline [&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5",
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
            onInsertSnippet: (targetEditor, range, source) => {
              insertComposeSnippet(
                targetEditor,
                range,
                source,
                commandOptions.current.getSnippetContext?.() ?? {}
              );
              selectNextSnippetField(
                targetEditor,
                range.from,
                targetEditor.state.selection.from
              );
            },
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
        text: updatedEditor.getText({ blockSeparator: "\n\n" }),
      });
    },
  });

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
    getDocument: () =>
      editor ? { content: editor.getJSON(), version: 1 } : null,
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
      if (editor?.isEditable !== true) {
        return false;
      }
      let position = editor.state.doc.content.size;
      editor.state.doc.descendants((node, offset) => {
        if (
          node.type.name === "blockquote" ||
          typeof node.attrs["data-compose-quote"] === "string"
        ) {
          position = Math.min(position, offset);
          return false;
        }
        return true;
      });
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
    editor.commands.setContent(document?.content ?? (next || "<p></p>"), {
      emitUpdate: false,
    });
  }, [document, editor, html]);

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
      onCreateSnippet,
      onRecordingCancel,
      onRecordingStart,
      onRecordingStop,
      openBookingLink: () => {
        if (editor?.isEditable === true) {
          const { from, to } = editor.state.selection;
          setLinkUrl("");
          setLinkError("");
          setLink({ kind: "booking", range: { from, to } });
        }
      },
      placeholder,
      recording,
      recordingAnalyser,
      recordingStarting,
      recordingSupported,
      transcribing,
    }),
    [
      density,
      disabled,
      editor,
      onCreateSnippet,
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
      bookingLink && from !== to
        ? chain.setTextSelection(link.range).setLink({ href: url.href }).run()
        : chain
            .insertContentAt(link.range, {
              marks: [{ attrs: { href: url.href }, type: "link" }],
              text: bookingLink ? "Book a time" : url.href,
              type: "text",
            })
            .run();
    if (inserted) {
      setLink(null);
    }
  };

  return (
    <ComposeEditorContext value={contextValue}>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {editor && disabled !== true && !recording && !transcribing ? (
        <BubbleMenu
          editor={editor}
          appendTo={() => window.document.body}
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
   * `seamless` drops the card and its focus ring so the body can sit inside the
   * composer sheet as one continuous surface.
   */
  chrome?: "default" | "seamless";
  className?: string;
  invalid?: boolean;
}) => {
  const { density, disabled, editor, placeholder } = useComposeEditor();
  let editorBody: ReactNode;

  if (editor) {
    editorBody = (
      <EditorContent
        className={cn("overflow-y-auto p-4 [&>.ProseMirror]:min-h-full", {
          "absolute inset-0": density === "comfortable",
        })}
        editor={editor}
      />
    );
  } else {
    editorBody = (
      <div
        aria-hidden
        className={cn("h-full p-4 text-muted-fg", {
          "min-h-28": density === "compact",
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
          "has-[.ProseMirror:focus-visible]:border-ring has-[.ProseMirror:focus-visible]:outline-hidden aria-invalid:border-destructive aria-invalid:focus-within:border-destructive":
            chrome === "default",
          "min-h-0": chrome === "seamless" && density === "comfortable",
          "min-h-28": density === "compact",
          "rounded-none border-0 bg-transparent shadow-none":
            chrome === "seamless",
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

export const ComposeEditorToolbar = ({
  chrome = "default",
  className,
  leading,
  trailing,
}: {
  /** `footer` seats the toolbar as the composer sheet's own band, not a floating bar. */
  chrome?: "default" | "footer" | "selection";
  className?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
}) => {
  const { disabled, editor, onCreateSnippet, openBookingLink } =
    useComposeEditor();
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

  const formattingControls = (
    <ToolbarGroup>
      {formatActions
        .filter(
          (action) =>
            chrome !== "selection" ||
            ["bold", "italic", "underline", "bullet-list"].includes(action.id)
        )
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
              size={chrome === "selection" ? "icon-sm" : "icon"}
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
          size="icon"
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
          size="icon"
          type="button"
        >
          <Icon icon={ArrowTurnForwardIcon} />
        </ToolbarButton>
      </IconButtonTooltip>
    </ToolbarGroup>
  );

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
                onClick={openBookingLink}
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

export const ComposeEditorDictationButton = () => {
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
        size="icon"
        type="button"
      >
        <Icon icon={AiMicIcon} />
      </ToolbarButton>
    </IconButtonTooltip>
  );
};
