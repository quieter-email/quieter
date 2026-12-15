import { Directory, Paths } from "expo-file-system";

// Shared files and Quick Look previews can outlive the presenting screen.
export const clearAttachments = (scope: "expired" | "all") => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  try {
    for (const entry of Paths.cache.list()) {
      if (
        entry instanceof Directory &&
        /^quieter-attachment-[a-f0-9-]{36}$/iu.test(entry.name) &&
        (scope === "all" ||
          (entry.info().modificationTime ?? Infinity) < cutoff)
      ) {
        entry.delete();
      }
    }
  } catch {
    // The OS may evict cache entries during cleanup.
  }
};
