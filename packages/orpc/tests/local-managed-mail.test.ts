import { describe, expect, it, vi } from "vite-plus/test";

import {
  assertLocalMailDomain,
  resolveLocalMailTransport,
} from "../src/local-managed-mail";

vi.mock(import("@quieter/env/server"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    serverEnv: {
      ...actual.serverEnv,
      QUIETER_DEPLOYMENT_ENV: "local" as const,
    },
  };
});
const snapshot = {
  bcc: [],
  cc: [],
  kind: "mailbox",
  replyTo: [],
  sender: "test@example.com",
  to: [],
} as const;

describe("managed-mail provider isolation", () => {
  it("blocks real domain changes and external delivery in local development", () => {
    expect(assertLocalMailDomain).toThrow("deployed environment");
    expect(() =>
      resolveLocalMailTransport({
        ...snapshot,
        bcc: [],
        cc: [],
        replyTo: [],
        to: [],
      })
    ).toThrow("deployed environment");
  });
});
