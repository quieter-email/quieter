import { vi } from "vite-plus/test";

vi.stubEnv("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/quieter");
// Provider contract tests use mocked transports; local isolation has its own tests.
vi.stubEnv("QUIETER_DEPLOYMENT_ENV", "production");

// Provider fixtures have no enrolled personal mailbox or ownership table.
vi.mock(import("./packages/database/src/mailbox-ownership"), async (load) => {
  const actual = await load();
  return {
    ...actual,
    readPersonalGmailOwnership: vi
      .fn<typeof actual.readPersonalGmailOwnership>()
      .mockResolvedValue(null),
  };
});
