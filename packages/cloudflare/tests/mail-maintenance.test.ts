import { configureServerEnv } from "@quieter/env/server";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, test, vi } from "vite-plus/test";

import type { runMailMaintenance } from "../src/mail-maintenance-tasks";

vi.mock(import("../src/mail-maintenance-tasks"), () => ({
  runMailMaintenance: vi
    .fn<typeof runMailMaintenance>()
    .mockResolvedValue({ nextWakeAt: null }),
}));

const scheduler = (task: string) =>
  env.MailMaintenanceScheduler.getByName(JSON.stringify([task, "global"]));

describe("recurring mail maintenance", () => {
  test("starts recurring tasks that enrollment never registered", async () => {
    const recovery = scheduler("billing-recovery");
    await runInDurableObject(recovery, async (_instance, state) => {
      configureServerEnv({ QUIETER_DEPLOYMENT_ENV: "production" });
      await state.storage.put("pending", {
        cursor: null,
        dueAt: 0,
        retries: 0,
        scopeKey: "global",
        task: "billing-recovery",
      });
      await state.storage.setAlarm(Date.now() + 86_400_000);
    });

    await expect(runDurableObjectAlarm(recovery)).resolves.toBeTruthy();

    const [deadlinesAt, retentionAt] = await Promise.all(
      ["account-deadlines", "mail-retention"].map(
        async (task) =>
          await runInDurableObject(
            scheduler(task),
            async (_instance, state) => await state.storage.getAlarm()
          )
      )
    );
    expect(deadlinesAt).not.toBeNull();
    expect(deadlinesAt).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(retentionAt).not.toBeNull();
    expect(retentionAt).toBeLessThanOrEqual(Date.now() + 60 * 60_000);
  });
});
