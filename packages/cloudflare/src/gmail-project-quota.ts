import { serverEnv } from "@quieter/env/server";
import { DurableObject } from "cloudflare:workers";

import { withDurableObjectReporting } from "./durable-object";
import { gmailDispatchUsesFreshQueue } from "./gmail-mailbox-scheduler";
import type { GmailDispatch } from "./gmail-mailbox-scheduler";
import { reportWorkerError } from "./worker-runtime";

const MAX_QUOTA_SHARDS = 16;
const MAX_REQUEST_UNITS = 3000;
const CREDIT_TTL_MS = 2000;
const LANE_SHARE = { background: 0.4, fresh: 0.55, watch: 0.05 } as const;
const BULK_BACKGROUND_SHARE = 0.1;
const BULK_ACCOUNT_UNITS_PER_MINUTE = 600;
const BULK_MAX_SLICE_UNITS = 400;
const BULK_BACKGROUND_HEADROOM = 512;
const BULK_WINDOW_MS = 60_000;
const BULK_CREDIT_TTL_MS = 45_000;
const BULK_RESERVATION_RECHECK_MS = 5000;
const BULK_PROJECT_WINDOW_KEY = "bulk-project-window";
type QuotaLane = keyof typeof LANE_SHARE;
type Credit = { units: number; validUntil: number };
type QuotaPool = { available: number; updatedAt: number };
type QuotaDecision =
  | { kind: "granted"; credit: Credit }
  | { kind: "deferred"; retryAt: number };
type BulkQuotaCharge = { expiresAt: number; units: number };
type BulkQuotaReservation = BulkQuotaCharge & {
  id: string;
  spent: number;
  lastSpentAt: number;
  validUntil: number;
};
type BulkAccountQuota = {
  charges: BulkQuotaCharge[];
  reservations: BulkQuotaReservation[];
};
type BulkQuotaDecision =
  | Extract<QuotaDecision, { kind: "deferred" }>
  | { kind: "granted"; credit: BulkQuotaReservation };
type BulkQuotaContext = {
  emailAddress: string;
  quotaUnits: number;
  task: "bulk-mail-jobs";
};

const gmailShardCount = () =>
  Math.min(
    MAX_QUOTA_SHARDS,
    Math.max(
      1,
      Math.floor(
        (serverEnv.QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE *
          LANE_SHARE.background) /
          (2 * MAX_REQUEST_UNITS)
      )
    )
  );

const modelShardCount = () =>
  Math.min(
    MAX_QUOTA_SHARDS,
    Math.max(
      1,
      Math.floor(
        (serverEnv.QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE ?? 160) / 10
      )
    )
  );

const gmailLaneUnitsPerMinute = (lane: QuotaLane) =>
  (serverEnv.QUIETER_GMAIL_BACKGROUND_QUOTA_UNITS_PER_MINUTE *
    LANE_SHARE[lane]) /
  gmailShardCount();

const refillQuota = (
  past: QuotaPool | undefined,
  now: number,
  burst: number,
  unitsPerMinute: number
) => {
  const rate = (unitsPerMinute - burst) / (60_000 + CREDIT_TTL_MS);
  const units = Math.min(
    burst,
    past === undefined
      ? burst
      : past.available + Math.max(0, now - past.updatedAt) * rate
  );
  return { rate, units };
};

const bulkQuotaRetryAt = (
  charges: BulkQuotaCharge[],
  limit: number,
  needed: number,
  now: number
) => {
  let deficit =
    charges.reduce((sum, charge) => sum + charge.units, needed) - limit;
  if (deficit <= 0) {
    return now;
  }
  for (const charge of charges.toSorted((a, b) => a.expiresAt - b.expiresAt)) {
    deficit -= charge.units;
    if (deficit <= 0) {
      if (charge.expiresAt > now + BULK_WINDOW_MS + 1000) {
        // A live reservation normally releases its unused units before expiry.
        return Math.min(
          charge.expiresAt - BULK_WINDOW_MS,
          now + BULK_RESERVATION_RECHECK_MS
        );
      }
      return charge.expiresAt;
    }
  }
  throw new Error("Bulk Gmail slice exceeds the quota window.");
};

const updateBulkQuotaCharge = (
  charges: BulkQuotaCharge[],
  expiresAt: number,
  delta: number
) => {
  const units =
    (charges.find((charge) => charge.expiresAt === expiresAt)?.units ?? 0) +
    delta;
  const otherCharges = charges.filter(
    (charge) => charge.expiresAt !== expiresAt
  );
  return units > 0 ? [...otherCharges, { expiresAt, units }] : otherCharges;
};

class GmailProjectQuotaBase extends DurableObject<Env> {
  #acquire(input: {
    bucket: QuotaLane | "model";
    burst: number;
    needed: number;
    requestsPerMinute: number | undefined;
  }): QuotaDecision {
    // oxlint-disable-next-line node/no-sync -- Cloudflare's embedded SQLite transaction has no Node filesystem I/O.
    return this.ctx.storage.transactionSync(() => {
      const { kv } = this.ctx.storage;
      const now = Date.now();
      const blockedUntil = kv.get<number>("blockedUntil") ?? 0;
      if (blockedUntil > now) {
        return { kind: "deferred", retryAt: blockedUntil };
      }

      if (input.requestsPerMinute === undefined) {
        return {
          credit: { units: 32, validUntil: now + CREDIT_TTL_MS },
          kind: "granted",
        };
      }
      const { rate, units } = refillQuota(
        kv.get<QuotaPool>(input.bucket),
        now,
        input.burst,
        input.requestsPerMinute
      );
      if (units < input.needed) {
        return {
          kind: "deferred",
          retryAt: now + Math.ceil((input.needed - units) / rate),
        };
      }

      const target = Math.max(
        input.needed,
        Math.min(512, Math.floor(rate * CREDIT_TTL_MS))
      );
      const granted = Math.floor(Math.min(target, units));
      kv.put(input.bucket, { available: units - granted, updatedAt: now });
      return {
        credit: { units: granted, validUntil: now + CREDIT_TTL_MS },
        kind: "granted",
      };
    });
  }

  acquire(lane: QuotaLane, needed: number): QuotaDecision {
    return this.#acquire({
      bucket: lane,
      burst: lane === "watch" ? 100 : MAX_REQUEST_UNITS,
      needed,
      requestsPerMinute: gmailLaneUnitsPerMinute(lane),
    });
  }

  reserveBulkSlice(accountHash: string, quotaUnits: number): BulkQuotaDecision {
    if (
      !Number.isSafeInteger(quotaUnits) ||
      quotaUnits <= 0 ||
      quotaUnits > BULK_MAX_SLICE_UNITS
    ) {
      throw new Error("Bulk Gmail slice exceeds the allowed quote.");
    }

    // oxlint-disable-next-line node/no-sync -- Project and account reservations commit together in Cloudflare's SQLite storage.
    return this.ctx.storage.transactionSync(() => {
      const { kv } = this.ctx.storage;
      const now = Date.now();
      const blockedUntil = kv.get<number>("blockedUntil") ?? 0;
      if (blockedUntil > now) {
        return { kind: "deferred", retryAt: blockedUntil };
      }

      const projectLimit =
        gmailLaneUnitsPerMinute("background") * BULK_BACKGROUND_SHARE;
      const background = refillQuota(
        kv.get<QuotaPool>("background"),
        now,
        MAX_REQUEST_UNITS,
        gmailLaneUnitsPerMinute("background")
      );
      const accountKey = `bulk-account-window:${accountHash}`;
      const account = kv.get<BulkAccountQuota>(accountKey);
      const active = ({ expiresAt }: BulkQuotaCharge) => expiresAt > now;
      const project = (
        kv.get<BulkQuotaCharge[]>(BULK_PROJECT_WINDOW_KEY) ?? []
      ).filter(active);
      const charges = account?.charges.filter(active) ?? [];
      const reservations = account?.reservations.filter(active) ?? [];
      const retryAt = Math.max(
        bulkQuotaRetryAt(project, projectLimit, quotaUnits, now),
        bulkQuotaRetryAt(
          [...charges, ...reservations],
          BULK_ACCOUNT_UNITS_PER_MINUTE,
          quotaUnits,
          now
        ),
        now +
          Math.ceil(
            (quotaUnits + BULK_BACKGROUND_HEADROOM - background.units) /
              background.rate
          )
      );
      if (retryAt > now) {
        return { kind: "deferred", retryAt };
      }

      const validUntil = now + BULK_CREDIT_TTL_MS;
      const credit: BulkQuotaReservation = {
        // An interrupted Worker can spend credit until its deadline.
        expiresAt: Math.ceil(validUntil / 1000) * 1000 + BULK_WINDOW_MS,
        id: crypto.randomUUID(),
        lastSpentAt: now,
        spent: 0,
        units: quotaUnits,
        validUntil,
      };
      kv.put(accountKey, { charges, reservations: [...reservations, credit] });
      kv.put(
        BULK_PROJECT_WINDOW_KEY,
        updateBulkQuotaCharge(project, credit.expiresAt, quotaUnits)
      );
      return { credit, kind: "granted" };
    });
  }

  consumeBulkSlice(
    accountHash: string,
    id: string,
    needed: number
  ): number | null {
    // oxlint-disable-next-line node/no-sync -- Foreground usage and consumption of the reservation must commit together.
    return this.ctx.storage.transactionSync(() => {
      const { kv } = this.ctx.storage;
      const now = Date.now();
      const blockedUntil = kv.get<number>("blockedUntil") ?? 0;
      if (blockedUntil > now) {
        return blockedUntil;
      }
      const accountKey = `bulk-account-window:${accountHash}`;
      const account = kv.get<BulkAccountQuota>(accountKey);
      const credit = account?.reservations.find(
        (reservation) => reservation.id === id
      );
      if (
        account === undefined ||
        credit === undefined ||
        credit.validUntil <= now
      ) {
        return now + 250;
      }
      if (
        !Number.isSafeInteger(needed) ||
        needed <= 0 ||
        credit.spent + needed > credit.units
      ) {
        throw new Error("Bulk Gmail slice exceeded its declared quota.");
      }
      const background = refillQuota(
        kv.get<QuotaPool>("background"),
        now,
        MAX_REQUEST_UNITS,
        gmailLaneUnitsPerMinute("background")
      );
      if (background.units < needed + BULK_BACKGROUND_HEADROOM) {
        return (
          now +
          Math.ceil(
            (credit.units + BULK_BACKGROUND_HEADROOM - background.units) /
              background.rate
          )
        );
      }
      credit.spent += needed;
      credit.lastSpentAt = now;
      kv.put(accountKey, account);
      kv.put("background", {
        available: background.units - needed,
        updatedAt: now,
      });
      return null;
    });
  }

  releaseBulkSlice(accountHash: string, id: string) {
    // oxlint-disable-next-line node/no-sync -- Release of both accounting reservations must be atomic.
    this.ctx.storage.transactionSync(() => {
      const { kv } = this.ctx.storage;
      const now = Date.now();
      const accountKey = `bulk-account-window:${accountHash}`;
      const account = kv.get<BulkAccountQuota>(accountKey);
      const credit = account?.reservations.find(
        (reservation) => reservation.id === id
      );
      if (account === undefined || credit === undefined) {
        return;
      }

      account.reservations = account.reservations.filter(
        (reservation) => reservation.id !== id && reservation.expiresAt > now
      );
      account.charges = account.charges.filter(
        ({ expiresAt }) => expiresAt > now
      );
      let project = (
        kv.get<BulkQuotaCharge[]>(BULK_PROJECT_WINDOW_KEY) ?? []
      ).filter(({ expiresAt }) => expiresAt > now);
      project = updateBulkQuotaCharge(project, credit.expiresAt, -credit.units);
      const spentExpiresAt =
        Math.ceil(credit.lastSpentAt / 1000) * 1000 + BULK_WINDOW_MS;
      if (credit.spent > 0 && spentExpiresAt > now) {
        project = updateBulkQuotaCharge(project, spentExpiresAt, credit.spent);
        account.charges = updateBulkQuotaCharge(
          account.charges,
          spentExpiresAt,
          credit.spent
        );
      }
      kv.put(BULK_PROJECT_WINDOW_KEY, project);
      kv.put(accountKey, account);
    });
  }

  // An older maintenance Worker can still make single-request admissions during rollout.
  acquireBulk(accountHash: string, needed: number): number | null {
    const admission = this.reserveBulkSlice(accountHash, needed);
    if (admission.kind === "deferred") {
      return admission.retryAt;
    }
    try {
      return this.consumeBulkSlice(accountHash, admission.credit.id, needed);
    } finally {
      this.releaseBulkSlice(accountHash, admission.credit.id);
    }
  }

  acquireModel(): QuotaDecision {
    const configured =
      serverEnv.QUIETER_GMAIL_BACKGROUND_AI_REQUESTS_PER_MINUTE;
    const partition =
      configured === undefined ? undefined : configured / modelShardCount();
    return this.#acquire({
      bucket: "model",
      burst: Math.max(2, Math.floor((partition ?? 0) / 30)),
      needed: 1,
      requestsPerMinute: partition,
    });
  }

  pause(until: number) {
    // oxlint-disable-next-line node/no-sync -- Cloudflare's embedded SQLite transaction has no Node filesystem I/O.
    this.ctx.storage.transactionSync(() => {
      const { kv } = this.ctx.storage;
      if (until > (kv.get<number>("blockedUntil") ?? 0)) {
        kv.put("blockedUntil", until);
      }
    });
  }
}

const ReportedGmailProjectQuota = withDurableObjectReporting(
  "GmailProjectQuota",
  GmailProjectQuotaBase
);
export type GmailProjectQuota = GmailProjectQuotaBase;
export { ReportedGmailProjectQuota as GmailProjectQuota };

const workerCredits = new Map<string, Credit>();
const observedPause = new Map<"gmail" | "model", number>();

const consumeQuota = async (input: {
  bucket: string;
  needed: number;
  acquire: () => Promise<QuotaDecision>;
}): Promise<number | null> => {
  const balance = workerCredits.get(input.bucket);
  if (
    balance !== undefined &&
    balance.validUntil > Date.now() &&
    balance.units >= input.needed
  ) {
    balance.units -= input.needed;
    return null;
  }
  let result: QuotaDecision;
  try {
    result = await input.acquire();
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== "Network connection lost." ||
      ("overloaded" in error && error.overloaded === true)
    ) {
      throw error;
    }
    // A lost grant still counts against the pool. Let it expire and use only confirmed credit.
    await scheduler.wait(CREDIT_TTL_MS);
    result = await input.acquire();
  }
  if (result.kind === "deferred") {
    return result.retryAt;
  }

  const now = Date.now();
  const granted = result.credit;
  if (granted.validUntil <= now) {
    return now;
  }
  const current = workerCredits.get(input.bucket);
  if (current !== undefined && current.validUntil > now) {
    granted.units += current.units;
    granted.validUntil = Math.min(granted.validUntil, current.validUntil);
  }
  granted.units -= input.needed;
  workerCredits.set(input.bucket, granted);
  return null;
};

export const withProjectGmailQuota = async <T>(
  env: Pick<Env, "GmailProjectQuota">,
  dispatch:
    | GmailDispatch
    | BulkQuotaContext
    | { task: "older-mail"; mailboxId: string },
  execute: () => Promise<T>
) => {
  const {
    AiProviderDeferredError,
    GmailBackgroundQuotaDeferredError,
    withAiProviderAdmission,
    withGmailBackgroundQuota,
  } = await import("@quieter/orpc/gmail-work");
  const bulk = dispatch.task === "bulk-mail-jobs";
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        bulk ? dispatch.emailAddress.trim().toLowerCase() : dispatch.mailboxId
      )
    )
  );
  const hash = digest[0] ?? 0;
  const namespace =
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" ||
    serverEnv.QUIETER_SELF_HOSTED === true
      ? env.GmailProjectQuota
      : env.GmailProjectQuota.jurisdiction("eu");
  const quotaStub = (kind: "gmail" | "model", index: number) =>
    namespace.getByName(
      `${kind}-v1-${index}`,
      serverEnv.QUIETER_SELF_HOSTED === true
        ? undefined
        : { locationHint: "weur" }
    );

  const pause = async (kind: "gmail" | "model", delayMs: number) => {
    const now = Date.now();
    const until = Math.ceil((now + delayMs) / 1000) * 1000;
    if ((observedPause.get(kind) ?? 0) >= until) {
      return;
    }
    observedPause.set(kind, until);
    for (const key of workerCredits.keys()) {
      if (key.startsWith(`${kind}:`)) {
        workerCredits.delete(key);
      }
    }
    const results = await Promise.allSettled(
      Array.from({ length: MAX_QUOTA_SHARDS }, async (_, index) => {
        await quotaStub(kind, index).pause(until);
      })
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined) {
      reportWorkerError(failed.reason, {
        category: "gmail_provider_quota_pause_failed",
        route: bulk ? dispatch.task : "queue",
      });
    }
  };

  if (bulk) {
    const account = digest.toHex();
    const stub = quotaStub("gmail", hash % gmailShardCount());
    const admission = await stub.reserveBulkSlice(account, dispatch.quotaUnits);
    if (admission.kind === "deferred") {
      throw new GmailBackgroundQuotaDeferredError(
        admission.retryAt + Math.floor(Math.random() * 1000)
      );
    }

    try {
      return await withGmailBackgroundQuota(
        {
          observeProjectLimit: async (retryAfterMs) => {
            await pause("gmail", Math.max(60_000, retryAfterMs));
          },
          reserve: async (needed) => {
            const retryAt = await stub.consumeBulkSlice(
              account,
              admission.credit.id,
              needed
            );
            if (retryAt !== null) {
              throw new GmailBackgroundQuotaDeferredError(
                retryAt + Math.floor(Math.random() * 1000)
              );
            }
          },
        },
        execute
      );
    } finally {
      try {
        await stub.releaseBulkSlice(account, admission.credit.id);
      } catch (error) {
        reportWorkerError(error, {
          category: "gmail_bulk_quota_release_failed",
          route: dispatch.task,
        });
      }
    }
  }

  return await withGmailBackgroundQuota(
    {
      observeProjectLimit: async (retryAfterMs) => {
        await pause("gmail", Math.max(60_000, retryAfterMs));
      },
      reserve: async (needed, purpose) => {
        const now = Date.now();
        const pausedUntil = observedPause.get("gmail") ?? 0;
        if (pausedUntil > now) {
          throw new GmailBackgroundQuotaDeferredError(pausedUntil);
        }
        const shard = hash % gmailShardCount();
        const preferred =
          dispatch.task !== "older-mail" &&
          gmailDispatchUsesFreshQueue(dispatch)
            ? "fresh"
            : "background";
        const lane = purpose === "watch" ? "watch" : preferred;
        const choices: readonly QuotaLane[] =
          lane === "background" ? [lane] : [lane, "background"];
        let earliest = Infinity;
        for (const choice of choices) {
          const retryAt = await consumeQuota({
            acquire: async () =>
              await quotaStub("gmail", shard).acquire(choice, needed),
            bucket: `gmail:${shard}:${choice}`,
            needed,
          });
          if (retryAt === null) {
            return;
          }
          earliest = Math.min(earliest, retryAt);
        }
        throw new GmailBackgroundQuotaDeferredError(
          Math.max(now + 250, earliest) + Math.floor(Math.random() * 1000)
        );
      },
    },
    async () =>
      await withAiProviderAdmission(
        {
          observeRateLimit: async (retryAfterMs) => {
            await pause("model", Math.max(10_000, retryAfterMs));
          },
          reserve: async () => {
            if (
              dispatch.task !== "older-mail" &&
              dispatch.task !== "catchup" &&
              dispatch.task !== "memory" &&
              dispatch.task !== "importance"
            ) {
              return;
            }
            const pausedUntil = observedPause.get("model") ?? 0;
            if (pausedUntil > Date.now()) {
              throw new AiProviderDeferredError(pausedUntil);
            }
            const shard = hash % modelShardCount();
            const retryAt = await consumeQuota({
              acquire: async () =>
                await quotaStub("model", shard).acquireModel(),
              bucket: `model:${shard}`,
              needed: 1,
            });
            if (retryAt !== null) {
              throw new AiProviderDeferredError(
                retryAt + 250 + Math.floor(Math.random() * 1000)
              );
            }
          },
        },
        execute
      )
  );
};
