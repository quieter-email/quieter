import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

const sessionSchema = z.record(z.string(), z.unknown());
type PreviewSession = { key?: string; values?: Record<string, unknown> };
const sessions = new WeakMap<QueryClient, PreviewSession>();

export const bindPreviewSession = (
  client: QueryClient,
  sessionId: string | undefined
) => {
  if (sessionId && typeof window !== "undefined") {
    sessions.set(client, { key: `quieter:preview:v1:${sessionId}` });
  } else {
    sessions.set(client, { values: {} });
  }
};

export const clearPreviewSession = (client: QueryClient) => {
  const session = sessions.get(client);
  sessions.delete(client);
  if (session?.key) {
    try {
      window.sessionStorage.removeItem(session.key);
    } catch {
      // Storage can be disabled.
    }
  }
};

const getPreviewSession = (client: QueryClient) => {
  const session = sessions.get(client);
  if (session?.key && !session.values) {
    try {
      const raw = window.sessionStorage.getItem(session.key);
      session.values = raw ? sessionSchema.parse(JSON.parse(raw)) : {};
    } catch {
      session.values = {};
    }
  }
  return session;
};

export const readPreviewData = <T>(
  client: QueryClient,
  key: string,
  schema: z.ZodType<T>
) => {
  const session = getPreviewSession(client);
  return schema.safeParse(session?.values?.[key]).data;
};

export const writePreviewData = (
  client: QueryClient,
  key: string,
  value: unknown
) => {
  const session = getPreviewSession(client);
  if (!session?.values) {
    return;
  }
  session.values[key] = value;
  if (!session.key) {
    return;
  }
  try {
    window.sessionStorage.setItem(session.key, JSON.stringify(session.values));
  } catch {
    // Keep the current preview usable when storage is disabled or full.
  }
};
