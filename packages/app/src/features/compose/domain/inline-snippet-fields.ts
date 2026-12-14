import {
  getSnippetFieldLabel,
  getSnippetMarkers,
  resolveSnippetVariables,
} from "@quieter/mail/compose/schema";
import type { SnippetContextValues } from "@quieter/mail/compose/schema";
import { cn } from "@quieter/ui/cn";
import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorState } from "@tiptap/pm/state";
import { Transform } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

type SnippetField = {
  from: number;
  key: string;
  to: number;
  value?: string;
};

type SnippetState = {
  context: SnippetContextValues;
  fields: SnippetField[];
};

export const snippetFieldsKey = new PluginKey<SnippetState>(
  "composeSnippetFields"
);

// The canonical marker text stays in the document so drafts, paste, undo and send checks keep working.
// It renders at zero size behind a readable label, so the field acts as one placeholder.
const placeholderClass =
  "inline-block whitespace-nowrap before:rounded-sm before:px-1 before:py-px before:text-body before:text-primary before:content-[attr(data-snippet-label)]";

// Received quotes are excluded from send validation, so markers inside them are not fields to fill.
const findSnippetFields = (
  doc: ProseMirrorNode,
  context: SnippetContextValues
) => {
  const fields: SnippetField[] = [];
  doc.descendants((node, position) => {
    if (typeof node.attrs["data-compose-quote"] === "string") {
      return false;
    }
    if (!node.isTextblock) {
      return true;
    }
    // Every inline leaf occupies one position, so text offsets map directly onto document positions.
    const text = node.textBetween(0, node.content.size, undefined, "\n");
    for (const marker of getSnippetMarkers(text)) {
      const resolved = resolveSnippetVariables(
        text.slice(marker.start, marker.end),
        context
      );
      fields.push({
        from: position + 1 + marker.start,
        key: marker.key,
        to: position + 1 + marker.end,
        value: resolved.fields.length === 0 ? resolved.text : undefined,
      });
    }
    return false;
  });
  return fields;
};

// Apply values to a separate document so copies and sends leave the draft and Undo history intact.
const replaceSnippetFields = (transform: Transform, fields: SnippetField[]) => {
  const { doc } = transform;
  for (const field of fields.toReversed()) {
    if (field.value !== undefined) {
      transform.replaceWith(
        field.from,
        field.to,
        doc.type.schema.text(field.value, doc.nodeAt(field.from)?.marks)
      );
    }
  }
};

export const resolveSnippetDocument = (
  doc: ProseMirrorNode,
  context: SnippetContextValues,
  mode: "draft" | "send" = "send"
) => {
  const fields = findSnippetFields(doc, context);
  if (mode === "draft") {
    for (const field of fields) {
      field.value ??= `[${getSnippetFieldLabel(field.key)}]`;
    }
  }
  const transform = new Transform(doc);
  replaceSnippetFields(transform, fields);
  return transform.doc;
};

const getSnippetFields = (state: EditorState) =>
  snippetFieldsKey.getState(state)?.fields ?? [];

export const isSnippetFieldSelected = (state: EditorState) =>
  getSnippetFields(state).some(
    (field) =>
      field.from === state.selection.from && field.to === state.selection.to
  );

const selectField = (editor: Editor, field: SnippetField | undefined) =>
  field !== undefined &&
  editor
    .chain()
    .focus()
    .setTextSelection({ from: field.from, to: field.to })
    .scrollIntoView()
    .run();

export const selectNextSnippetField = (
  editor: Editor,
  position: number,
  end = Number.POSITIVE_INFINITY
) => {
  const field = getSnippetFields(editor.state).find(
    (candidate) => candidate.value === undefined && candidate.to > position
  );
  return field !== undefined && field.from < end && selectField(editor, field);
};

const deleteField = (editor: Editor, field: SnippetField | undefined) =>
  field !== undefined &&
  editor.commands.deleteRange({ from: field.from, to: field.to });

export const SnippetFields = Extension.create({
  addKeyboardShortcuts() {
    const cursor = () =>
      this.editor.isEditable && this.editor.state.selection.empty
        ? this.editor.state.selection.from
        : null;
    return {
      Backspace: () =>
        deleteField(
          this.editor,
          getSnippetFields(this.editor.state).find(
            (field) => field.to === cursor()
          )
        ),
      Delete: () =>
        deleteField(
          this.editor,
          getSnippetFields(this.editor.state).find(
            (field) => field.from === cursor()
          )
        ),
      "Shift-Tab": () =>
        this.editor.isEditable &&
        selectField(
          this.editor,
          getSnippetFields(this.editor.state).findLast(
            (candidate) =>
              candidate.value === undefined &&
              candidate.from < this.editor.state.selection.from
          )
        ),
      Tab: () =>
        this.editor.isEditable &&
        selectNextSnippetField(this.editor, this.editor.state.selection.to),
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<SnippetState>({
        // A caret or selection edge cannot rest inside a placeholder; it takes the whole field instead.
        appendTransaction: (transactions, _oldState, state) => {
          const { selection } = state;
          if (
            !(selection instanceof TextSelection) ||
            !transactions.some(
              (transaction) =>
                transaction.selectionSet || transaction.docChanged
            )
          ) {
            return null;
          }
          const fields = getSnippetFields(state);
          const containing = (position: number) =>
            fields.find(
              (field) => field.from < position && position < field.to
            );
          if (selection.empty) {
            const field = containing(selection.head);
            return field
              ? state.tr.setSelection(
                  TextSelection.create(state.doc, field.from, field.to)
                )
              : null;
          }
          const forward = selection.head > selection.anchor;
          const anchorField = containing(selection.anchor);
          const headField = containing(selection.head);
          if (!anchorField && !headField) {
            return null;
          }
          const anchor = anchorField
            ? anchorField[forward ? "from" : "to"]
            : selection.anchor;
          const head = headField
            ? headField[forward ? "to" : "from"]
            : selection.head;
          return state.tr.setSelection(
            TextSelection.create(state.doc, anchor, head)
          );
        },
        key: snippetFieldsKey,
        props: {
          decorations: (state) => {
            const fields = getSnippetFields(state);
            if (fields.length === 0) {
              return null;
            }
            const { from, to } = state.selection;
            return DecorationSet.create(
              state.doc,
              fields.flatMap((field) => [
                // ProseMirror splits decorations at formatting boundaries. Put the label on the first character only.
                Decoration.inline(field.from, field.from + 1, {
                  class: cn(placeholderClass, {
                    "before:bg-primary/10":
                      field.from !== from || field.to !== to,
                    "before:bg-primary/20 before:ring-1 before:ring-primary/40":
                      field.from === from && field.to === to,
                  }),
                  "data-snippet-field": field.key,
                  "data-snippet-label":
                    field.value ?? getSnippetFieldLabel(field.key),
                  style: "font-size: 0",
                }),
                Decoration.inline(field.from + 1, field.to, {
                  style: "font-size: 0",
                }),
              ])
            );
          },
          handleClick: (view, _position, event) => {
            if (
              !view.editable ||
              event.shiftKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey ||
              !(event.target instanceof Element)
            ) {
              return false;
            }
            const element = event.target.closest("[data-snippet-field]");
            if (!element || !view.dom.contains(element)) {
              return false;
            }
            const start = view.posAtDOM(element, 0);
            const field = getSnippetFields(view.state).find(
              (candidate) => candidate.from === start
            );
            if (!field) {
              return false;
            }
            view.dispatch(
              view.state.tr.setSelection(
                TextSelection.create(view.state.doc, field.from, field.to)
              )
            );
            return true;
          },
          transformCopied: (slice, view) => {
            const { selection } = view.state;
            const fields = getSnippetFields(view.state).filter(
              (field) =>
                field.value !== undefined &&
                field.from >= selection.from &&
                field.to <= selection.to
            );
            if (fields.length === 0 || !slice.eq(selection.content())) {
              return slice;
            }
            const copy = view.state.tr;
            replaceSnippetFields(copy, fields);
            return copy.selection.content();
          },
        },
        state: {
          apply: (transaction, value) => {
            const next: unknown = transaction.getMeta(snippetFieldsKey);
            const context: SnippetContextValues =
              next !== null && typeof next === "object" ? next : value.context;
            return transaction.docChanged || context !== value.context
              ? { context, fields: findSnippetFields(transaction.doc, context) }
              : value;
          },
          init: (_config, state) => ({
            context: {},
            fields: findSnippetFields(state.doc, {}),
          }),
        },
      }),
    ];
  },
  name: "snippetFields",
  priority: 50,
});
