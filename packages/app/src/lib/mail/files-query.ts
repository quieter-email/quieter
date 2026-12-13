import { serializeStructuredSearchState } from "@quieter/mail/search";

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
