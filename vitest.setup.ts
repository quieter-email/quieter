import { expect, vi } from "vite-plus/test";

vi.stubEnv("DATABASE_URL", "postgresql://postgres@127.0.0.1:5432/quieter");
// Provider contract tests use mocked transports; local isolation has its own tests.
vi.stubEnv("QUIETER_DEPLOYMENT_ENV", "production");

// Only these existing transport fixtures lack an ownership table. Other suites
// must exercise the real mailbox guard, including stale enrollment checks.
const providerFixtures = [
  "chat-isolation",
  "correspondent-history",
  "gmail-request",
  "gmail-sync-retry",
  "gmail-token-refresh",
  "held-send-concurrency",
  "mail-dispatch",
  "scheduled-send-service",
];
const testPath = (expect.getState().testPath ?? "").replaceAll("\\", "/");
if (
  providerFixtures.some((name) =>
    testPath.endsWith(`/packages/orpc/tests/${name}.test.ts`)
  )
) {
  vi.doMock(
    import("./packages/database/src/mailbox-ownership"),
    async (load) => {
      const unenrolled = Promise.resolve(null);
      return {
        ...(await load()),
        readPersonalGmailOwnership: async () => await unenrolled,
      };
    }
  );
}
