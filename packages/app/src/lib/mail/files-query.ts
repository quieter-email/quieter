import {
  parseStructuredSearchQuery,
  serializeStructuredSearchState,
} from "@quieter/mail/search";

export const buildFilesQuery = (fileName: string) => {
  const name = fileName.trim();
  if (!name) {
    return "has:attachment";
  }
  return serializeStructuredSearchState({
    filters: [
      { type: "has", value: "attachment" },
      { type: "filename", value: name },
    ],
    text: "",
  });
};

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
