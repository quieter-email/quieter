import { openDB } from "idb";
import type { DBSchema } from "idb";

type DemoComposeDatabase = DBSchema & {
  messages: {
    key: [mailboxId: string, messageId: string];
    value: Record<string, File>;
  };
};

let database: ReturnType<typeof openDB<DemoComposeDatabase>> | undefined;

const openDemoFiles = async () => {
  database ??= openDB<DemoComposeDatabase>("quieter-demo-compose", 1, {
    upgrade(db) {
      db.createObjectStore("messages");
    },
  });
  return await database;
};

export const loadDemoComposeFile = async (
  mailboxId: string,
  messageId: string,
  fileId: string
) => {
  const db = await openDemoFiles();
  const files = await db.get("messages", [mailboxId, messageId]);
  return files?.[fileId];
};

export const saveDemoComposeFiles = async (
  mailboxId: string,
  messageId: string,
  files: Record<string, File>
) => {
  const db = await openDemoFiles();
  if (Object.keys(files).length > 0) {
    await db.put("messages", files, [mailboxId, messageId]);
  } else {
    await db.delete("messages", [mailboxId, messageId]);
  }
};
