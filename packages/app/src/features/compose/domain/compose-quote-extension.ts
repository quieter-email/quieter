import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const hiddenQuoteKey = new PluginKey<boolean>("composeHiddenQuote");

export const ComposeQuote = Extension.create({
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
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        // A collapsed history is display:none, so the browser drops clicks, arrows and select-all into the
        // empty trailing paragraph below it. Keep the caret in the authored reply and keep edits off the quote.
        appendTransaction: (transactions, _oldState, state) => {
          if (hiddenQuoteKey.getState(state) !== true) {
            return null;
          }
          const { doc, selection } = state;
          let quoteStart = 0;
          let index = 0;
          while (
            index < doc.childCount &&
            typeof doc.child(index).attrs["data-compose-quote"] !== "string"
          ) {
            quoteStart += doc.child(index).nodeSize;
            index += 1;
          }
          if (index === doc.childCount) {
            return null;
          }
          const isHidden = (position: number) => {
            if (position < quoteStart) {
              return false;
            }
            const $position = doc.resolve(position);
            if ($position.depth === 0) {
              return true;
            }
            const block = $position.node(1);
            return (
              typeof block.attrs["data-compose-quote"] === "string" ||
              (block.isTextblock && block.content.size === 0)
            );
          };
          let anchor = isHidden(selection.anchor)
            ? quoteStart
            : selection.anchor;
          let head = isHidden(selection.head) ? quoteStart : selection.head;
          if (
            Math.min(anchor, head) < quoteStart &&
            Math.max(anchor, head) > quoteStart
          ) {
            if (anchor > quoteStart) {
              anchor = quoteStart;
            } else {
              head = quoteStart;
            }
          }
          if (anchor === selection.anchor && head === selection.head) {
            return null;
          }
          const authoredEnd = TextSelection.findFrom(
            doc.resolve(quoteStart),
            -1,
            true
          )?.head;
          if (authoredEnd === undefined) {
            const paragraph =
              state.schema.topNodeType.contentMatch.defaultType?.create();
            if (
              !paragraph ||
              transactions.every((tr) => !tr.docChanged && !tr.selectionSet)
            ) {
              return null;
            }
            const tr = state.tr.insert(quoteStart, paragraph);
            return tr.setSelection(
              TextSelection.create(tr.doc, quoteStart + 1)
            );
          }
          return state.tr.setSelection(
            TextSelection.between(
              doc.resolve(anchor === quoteStart ? authoredEnd : anchor),
              doc.resolve(head === quoteStart ? authoredEnd : head)
            )
          );
        },
        filterTransaction: (tr, state) => {
          if (
            !tr.docChanged ||
            hiddenQuoteKey.getState(state) !== true ||
            tr.getMeta("preventUpdate") === true ||
            isHistoryTransaction(tr)
          ) {
            return true;
          }
          let offset = 0;
          for (let index = 0; index < state.doc.childCount; index += 1) {
            const node = state.doc.child(index);
            if (typeof node.attrs["data-compose-quote"] === "string") {
              // Drops use pointer coordinates, bypassing the caret constraint.
              if (
                tr.getMeta("uiEvent") === "drop" &&
                tr.selection.to > tr.mapping.map(offset)
              ) {
                return false;
              }
              // oxlint-disable-next-line unicorn/no-array-method-this-argument -- Mapping#map takes a position and bias.
              if (tr.doc.nodeAt(tr.mapping.map(offset, 1))?.eq(node) !== true) {
                return false;
              }
            }
            offset += node.nodeSize;
          }
          return true;
        },
        key: hiddenQuoteKey,
        props: {
          decorations: (state) => {
            const { doc } = state;
            const last = doc.lastChild;
            if (
              hiddenQuoteKey.getState(state) !== true ||
              doc.childCount < 2 ||
              last?.isTextblock !== true ||
              last.content.size !== 0 ||
              typeof doc.child(doc.childCount - 2).attrs[
                "data-compose-quote"
              ] !== "string"
            ) {
              return null;
            }
            // Chrome can move the native selection into Tiptap's trailing line before the next transaction.
            const end = doc.content.size;
            return DecorationSet.create(doc, [
              Decoration.node(end - last.nodeSize, end, { class: "hidden" }),
            ]);
          },
        },
        state: {
          apply: (tr, hidden) => {
            const next: unknown = tr.getMeta(hiddenQuoteKey);
            return typeof next === "boolean" ? next : hidden;
          },
          init: () => false,
        },
      }),
    ];
  },
  name: "composeQuote",
});
