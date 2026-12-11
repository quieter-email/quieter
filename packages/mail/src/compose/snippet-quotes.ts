import { parseFragment } from "parse5";
import type { DefaultTreeAdapterMap } from "parse5";

import type { MessageListItem } from "../messages";
import { buildComposeMessageQuotes } from "./message-quote";
import type { ComposeQuoteSource } from "./message-quote";
import type { ComposeDraftAnchor } from "./schema";
import {
  getSnippetMarkerTokens,
  getVisibleHtmlText,
} from "./snippet-variables";

// This projection is for validation only, never outgoing message content.
export const getAuthoredSnippetContent = (
  input: {
    bodyHtml?: string;
    bodyText?: string;
    draftAnchor?: ComposeDraftAnchor | null;
  },
  source: ComposeQuoteSource & Pick<MessageListItem, "id" | "threadId">
): { authoredBodyHtml: string; authoredBodyText: string } => {
  const bodyHtml = input.bodyHtml ?? "";
  const bodyText = input.bodyText ?? "";
  if (
    input.draftAnchor?.sourceMessageId !== source.id ||
    input.draftAnchor.sourceThreadId !== source.threadId
  ) {
    return { authoredBodyHtml: bodyHtml, authoredBodyText: bodyText };
  }
  const quotes = buildComposeMessageQuotes(source);
  const forwarding = input.draftAnchor.seededBy === "forward";
  const quoteHtml = forwarding ? quotes.forwardHtml : quotes.replyHtml;
  const quoteText = forwarding ? quotes.forwardText : quotes.replyText;
  const expected = parseFragment(quoteHtml, { scriptingEnabled: false });
  const actual = parseFragment(bodyHtml, { scriptingEnabled: false });
  const nodes = actual.childNodes.filter(
    (node) => "tagName" in node || ("value" in node && node.value.trim() !== "")
  );
  const expectedNodes = expected.childNodes.filter(
    (node) => "tagName" in node || ("value" in node && node.value.trim() !== "")
  );
  const expectedText = getVisibleHtmlText(expectedNodes)
    .replaceAll(/\s+/gu, " ")
    .trim();
  const compactExpected = expectedText.replaceAll(/\s+/gu, "");
  const expectedMarkers = getSnippetMarkerTokens(expectedText).join(" ");
  const formattedDate = quotes.formattedDate.replaceAll(/\s+/gu, " ").trim();
  const dateStart = formattedDate ? expectedText.indexOf(formattedDate) : -1;
  const dateEnd = dateStart + formattedDate.length;
  const compareLocalizedDate =
    dateStart !== -1 &&
    !expectedText.includes(formattedDate, dateEnd) &&
    getSnippetMarkerTokens(formattedDate).length === 0;
  const compactPrefix = expectedText
    .slice(0, dateStart)
    .replaceAll(/\s+/gu, "");
  const compactSuffix = expectedText.slice(dateEnd).replaceAll(/\s+/gu, "");
  const matches: {
    authoredDate?: string;
    nodes: DefaultTreeAdapterMap["childNode"][];
    quoteText: string;
  }[] = [];
  for (
    let index = 0;
    index <= nodes.length - expectedNodes.length;
    index += 1
  ) {
    const group = nodes.slice(index, index + expectedNodes.length);
    if (
      !group.every((node, offset) => {
        const target = expectedNodes[offset];
        return (
          target !== undefined &&
          ("tagName" in node ? node.tagName : null) ===
            ("tagName" in target ? target.tagName : null)
        );
      })
    ) {
      continue;
    }
    const candidateText = getVisibleHtmlText(group)
      .replaceAll(/\s+/gu, " ")
      .trim();
    if (getSnippetMarkerTokens(candidateText).join(" ") !== expectedMarkers) {
      continue;
    }
    const compactCandidate = candidateText.replaceAll(/\s+/gu, "");
    if (compactCandidate === compactExpected) {
      matches.push({ nodes: group, quoteText });
      continue;
    }
    const compactDateEnd = compactCandidate.length - compactSuffix.length;
    if (
      !compareLocalizedDate ||
      compactDateEnd <= compactPrefix.length ||
      !compactCandidate.startsWith(compactPrefix) ||
      !compactCandidate.endsWith(compactSuffix)
    ) {
      continue;
    }
    let start = 0;
    let end = candidateText.length;
    let compactOffset = 0;
    for (const match of candidateText.matchAll(/\S/gu)) {
      if (compactOffset === compactPrefix.length) {
        start = match.index;
      }
      if (compactOffset === compactDateEnd) {
        end = match.index;
        break;
      }
      compactOffset += match[0].length;
    }
    const candidateDate = candidateText.slice(start, end).trim();
    if (
      candidateDate.length > 0 &&
      getSnippetMarkerTokens(candidateDate).length === 0
    ) {
      matches.push({
        authoredDate: candidateDate,
        nodes: group,
        quoteText: quoteText.replace(quotes.formattedDate, candidateDate),
      });
    }
  }
  const [match] = matches;
  if (match === undefined || matches.length !== 1) {
    return { authoredBodyHtml: bodyHtml, authoredBodyText: bodyText };
  }
  const excluded = new Set(match.nodes);
  const authoredText: string[] = [];
  const htmlProjection: string[] = [];
  const editorProjection: string[] = [];
  const initialProjection: string[] = [];
  for (const node of actual.childNodes) {
    const text = getVisibleHtmlText([node]);
    htmlProjection.push(text);
    editorProjection.push(
      excluded.has(node) && "tagName" in node && node.tagName === "blockquote"
        ? getVisibleHtmlText([node], "quote")
        : text
    );
    if (excluded.has(node)) {
      authoredText.push("\n");
      if (node === match.nodes[0]) {
        authoredText.push(`\n${match.authoredDate ?? ""}\n`);
        initialProjection.push(`\n${match.quoteText}\n`);
      }
    } else {
      authoredText.push(text);
      initialProjection.push(text);
    }
  }
  const normalizedText = bodyText.replaceAll(/\s+/gu, " ").trim();
  const provenText = [htmlProjection, initialProjection, editorProjection].some(
    (projection) =>
      projection.join("").replaceAll(/\s+/gu, " ").trim() === normalizedText
  );
  const visibleAuthored = authoredText.join("");
  return {
    authoredBodyHtml: `<pre>${visibleAuthored
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")}</pre>`,
    authoredBodyText: provenText ? visibleAuthored : bodyText,
  };
};
