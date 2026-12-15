import { Directory, Paths } from "expo-file-system";

// Shared files and Quick Look previews can outlive the presenting screen.
export const clearAttachments = (scope: "expired" | "all") => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let entries: ReturnType<typeof Paths.cache.list>;
  try {
    entries = Paths.cache.list();
  } catch {
    return;
  }
  for (const entry of entries) {
    try {
      if (
        entry instanceof Directory &&
        /^quieter-attachment-[a-f0-9-]{36}$/iu.test(entry.name) &&
        (scope === "all" ||
          (entry.info().modificationTime ?? Infinity) < cutoff)
      ) {
        entry.delete();
      }
    } catch {
      // A file open in another app must not block cleanup of other attachments.
    }
  }
};
