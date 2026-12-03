import { normalizeLabelSelectionKey } from "@quieter/app/features/message-search/state/message-list-search-state";
import {
  hasGroupedMailSearch,
  parseStructuredSearchQuery,
  serializeStructuredSearchFilterToken,
  serializeStructuredSearchState,
} from "@quieter/mail/search";
import { parseMailSearchExpression } from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";

type LabelState = "excluded" | "included" | "neutral";

const conjuncts = (expression: MailSearchExpression): MailSearchExpression[] =>
  expression.type === "and"
    ? [...conjuncts(expression.left), ...conjuncts(expression.right)]
    : [expression];

const serializeTerm = (
  expression: MailSearchExpression,
  parent: "and" | "or" | "not"
): string => {
  switch (expression.type) {
    case "and":
    case "or": {
      const { left, right, type } = expression;
      const operator = type === "or" ? " OR " : " ";
      const term = `${serializeTerm(left, type)}${operator}${serializeTerm(right, type)}`;
      return parent === "not" || (parent === "and" && type === "or")
        ? `(${term})`
        : term;
    }
    case "not": {
      return `NOT ${serializeTerm(expression.operand, "not")}`;
    }
    case "filter": {
      return serializeStructuredSearchFilterToken(expression.filter);
    }
    case "text": {
      return expression.phrase
        ? JSON.stringify(expression.value)
        : expression.value;
    }
    default: {
      const exhaustive: never = expression;
      return exhaustive;
    }
  }
};

export const createSidebarLabelSearch = (query: string) => {
  const search = parseStructuredSearchQuery(query);
  let terms: MailSearchExpression[] = [];
  if (hasGroupedMailSearch(query)) {
    try {
      const expression = parseMailSearchExpression(query);
      if (expression !== null) {
        terms = conjuncts(expression);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
  }

  return (name: string, ids: readonly string[]) => {
    const aliases = new Set([name, ...ids].map(normalizeLabelSelectionKey));
    const matchingFilters = search.filters.filter(
      (filter) =>
        filter.type === "label" &&
        aliases.has(normalizeLabelSelectionKey(filter.value))
    );
    const matchingTerms = new Map<MailSearchExpression, boolean>();
    for (const term of terms) {
      let operand = term;
      let negated = false;
      while (operand.type === "not") {
        const { operand: inner } = operand;
        negated = !negated;
        operand = inner;
      }
      if (
        operand.type === "filter" &&
        operand.filter.type === "label" &&
        aliases.has(normalizeLabelSelectionKey(operand.filter.value))
      ) {
        matchingTerms.set(term, negated);
      }
    }
    let state: LabelState = "neutral";
    if (
      matchingFilters.some((filter) => filter.negated === true) ||
      [...matchingTerms.values()].includes(true)
    ) {
      state = "excluded";
    } else if (matchingFilters.length > 0 || matchingTerms.size > 0) {
      state = "included";
    }
    const withState = (next: LabelState) => {
      if (next === state && matchingFilters.length + matchingTerms.size <= 1) {
        return query;
      }
      const remainingTerms = terms
        .filter((term) => !matchingTerms.has(term))
        .map((term) => serializeTerm(term, "and"))
        .join(" ");
      const groupedTerms = remainingTerms === "" ? "" : `(${remainingTerms})`;
      return serializeStructuredSearchState({
        filters: [
          ...search.filters.filter(
            (filter) => !matchingFilters.includes(filter)
          ),
          ...(next === "neutral"
            ? []
            : [
                {
                  negated: next === "excluded",
                  type: "label" as const,
                  value: name,
                },
              ]),
        ],
        text: matchingTerms.size === 0 ? search.text : groupedTerms,
      });
    };
    return {
      actions: (onSearch: (query: string) => void) => [
        {
          label: "Search in label",
          onSelect: () => {
            onSearch(
              serializeStructuredSearchFilterToken({
                type: "label",
                value: name,
              })
            );
          },
        },
        ...(state === "excluded"
          ? []
          : [
              {
                label: "Exclude label",
                onSelect: () => {
                  onSearch(withState("excluded"));
                },
              },
            ]),
        ...(state === "neutral"
          ? []
          : [
              {
                label: "Remove label filter",
                onSelect: () => {
                  onSearch(withState("neutral"));
                },
              },
            ]),
      ],
      includeQuery: withState("included"),
      state,
    };
  };
};
