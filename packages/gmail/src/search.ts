import {
  hasGroupedMailSearch,
  serializeStructuredSearchFilterToken,
} from "@quieter/mail/search";
import { parseMailSearchExpression } from "@quieter/mail/search-expression";
import type { MailSearchExpression } from "@quieter/mail/search-expression";

export const serializeGmailSearchExpression = (
  expression: MailSearchExpression,
  negated = false,
  parent?: "and" | "or"
): string => {
  switch (expression.type) {
    case "not": {
      return serializeGmailSearchExpression(
        expression.operand,
        !negated,
        parent
      );
    }
    case "and":
    case "or": {
      const { left, right, type } = expression;
      let join = type;
      if (negated) {
        join = type === "and" ? "or" : "and";
      }
      const operator = join === "or" ? " OR " : " ";
      const terms = `${serializeGmailSearchExpression(left, negated, join)}${operator}${serializeGmailSearchExpression(right, negated, join)}`;
      if (join === parent) {
        return terms;
      }
      return join === "or" || parent === "or" ? `(${terms})` : terms;
    }
    case "filter": {
      const { filter } = expression;
      const value =
        (filter.type === "after" || filter.type === "before") &&
        /^\d{4}-\d{1,2}-\d{1,2}$/u.test(filter.value)
          ? filter.value.replaceAll("-", "/")
          : filter.value;
      return serializeStructuredSearchFilterToken({
        ...filter,
        negated,
        value,
      });
    }
    case "text": {
      const value = expression.phrase
        ? JSON.stringify(expression.value)
        : expression.value;
      return negated ? `-${value}` : value;
    }
    default: {
      const exhaustive: never = expression;
      return exhaustive;
    }
  }
};

export const translateGmailSearchQuery = (query: string | undefined) => {
  if (!query || !hasGroupedMailSearch(query)) {
    return query;
  }
  const expression = parseMailSearchExpression(query);
  return expression === null
    ? undefined
    : serializeGmailSearchExpression(expression);
};
