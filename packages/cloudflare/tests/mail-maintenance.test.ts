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
  test("starts the check for due account dates when enrollment never registered it", async () => {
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

    const alarmAt = await runInDurableObject(
      scheduler("account-deadlines"),
      async (_instance, state) => await state.storage.getAlarm()
    );
    expect(alarmAt).not.toBeNull();
    expect(alarmAt).toBeLessThanOrEqual(Date.now() + 60_000);
  });
});
