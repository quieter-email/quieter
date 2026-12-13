import { parseStructuredSearchQuery } from "@quieter/mail/search";

export { buildFilesQuery } from "@quieter/mail/search";

export const isFilesQuery = (query: string) => {
  if (query === "has:attachment") {
    return true;
  }
  if (!query.startsWith("has:attachment filename:")) {
    return false;
  }
  const { filters, text } = parseStructuredSearchQuery(query);
  return !text && filters.length === 2 && filters[1]?.type === "filename";
};
