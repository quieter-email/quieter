import { parseStructuredSearchQuery } from "@quieter/mail/search";
import type { ReactNode } from "react";

export const MailSearchHighlight = ({
  query,
  text,
}: {
  query: string;
  text: string;
}) => {
  if (!query || !text) {
    return text;
  }
  const terms = parseStructuredSearchQuery(query)
    .text.split(/[\s"]+/u)
    .filter((term) => term !== "" && !["AND", "OR", "NOT"].includes(term))
    .map((term) => term.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  if (terms.length === 0) {
    return text;
  }

  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(new RegExp(terms.join("|"), "giu"))) {
    parts.push(
      text.slice(start, match.index),
      <mark
        className="rounded-xs bg-q-yellow/25 text-q-yellow-fg"
        key={match.index}
      >
        {match[0]}
      </mark>
    );
    start = match.index + match[0].length;
  }
  parts.push(text.slice(start));
  return parts;
};
