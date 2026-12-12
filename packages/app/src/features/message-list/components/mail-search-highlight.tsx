"use client";

import {
  hasGroupedMailSearch,
  parseStructuredSearchQuery,
} from "@quieter/mail/search";
import { parseMailSearchExpression } from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";
import { createContext, useContext, useMemo } from "react";
import type { ReactNode } from "react";

type SearchField = "content" | "filename" | "subject";
type Highlights = Partial<Record<SearchField, RegExp>>;

const HighlightContext = createContext<Highlights>({});

const buildHighlights = (query: string): Highlights => {
  const terms: Record<SearchField, Set<string>> = {
    content: new Set(),
    filename: new Set(),
    subject: new Set(),
  };
  const collect = (expression: MailSearchExpression, negated = false) => {
    if (expression.type === "and" || expression.type === "or") {
      collect(expression.left, negated);
      collect(expression.right, negated);
    } else if (expression.type === "not") {
      collect(expression.operand, !negated);
    } else if (expression.type === "text" && !negated) {
      for (const field of Object.values(terms)) {
        field.add(expression.value);
      }
    } else if (expression.type === "filter" && !negated) {
      const { type, value } = expression.filter;
      if (type === "subject" || type === "filename" || type === "content") {
        terms[type].add(value);
      }
    }
  };

  try {
    const expression = parseMailSearchExpression(query);
    if (expression) {
      collect(expression);
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    // Raw provider operators can accompany ordinary text and structured filters.
    if (hasGroupedMailSearch(query)) {
      return {};
    }
    const { filters, text } = parseStructuredSearchQuery(query);
    for (const filter of filters) {
      collect({ filter, type: "filter" }, filter.negated);
    }
    for (const [token] of text.matchAll(/(?:[^\s"]|"(?:\\.|[^"\\])*")+/gu)) {
      if (token.startsWith("-") || token.includes(":")) {
        continue;
      }
      const phrase = token.startsWith('"');
      const value = phrase ? token.slice(1, -1) : token;
      if (value) {
        collect({ phrase, type: "text", value });
      }
    }
  }

  const highlights: Highlights = {};
  for (const field of ["content", "filename", "subject"] as const) {
    const fieldTerms = [...terms[field]].filter((term) => term.trim() !== "");
    if (fieldTerms.length > 0) {
      const pattern = fieldTerms
        .toSorted((left, right) => right.length - left.length)
        .map((term) => term.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
        .join("|");
      highlights[field] = new RegExp(pattern, "giu");
    }
  }
  return highlights;
};

export const MailSearchHighlightProvider = ({
  children,
  query,
}: {
  children: ReactNode;
  query: string;
}) => {
  const highlights = useMemo(() => buildHighlights(query), [query]);
  return <HighlightContext value={highlights}>{children}</HighlightContext>;
};

export const MailSearchHighlight = ({
  field,
  text,
}: {
  field: SearchField;
  text: string | undefined;
}) => {
  const pattern = useContext(HighlightContext)[field];
  if (!pattern || !text) {
    return text;
  }

  const parts: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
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
