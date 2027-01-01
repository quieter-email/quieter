import { randomUUID } from "node:crypto";

import { db } from "@quieter/database/client";
import {
  mailbox,
  managedMailMessage,
  managedMailRuleBackfill,
} from "@quieter/database/schema";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { reportMailFailure } from "../../mail-failure";
import { applyManagedRulesToMessage } from "./evaluator";
import { managedRuleSnapshotSchema } from "./snapshot";

export const processManagedRuleBackfills = async () => {
  const deadline = Date.now() + 25_000;
  const jobs = await db
    .select({ id: managedMailRuleBackfill.id, provider: mailbox.provider })
    .from(managedMailRuleBackfill)
    .innerJoin(mailbox, eq(managedMailRuleBackfill.mailboxId, mailbox.id))
    .where(
      and(
        inArray(managedMailRuleBackfill.status, ["pending", "running"]),
        or(
          isNull(managedMailRuleBackfill.leasedUntil),
          lt(managedMailRuleBackfill.leasedUntil, new Date())
        )
      )
    )
    .orderBy(asc(managedMailRuleBackfill.updatedAt))
    .limit(10);
  for (const job of jobs) {
    if (Date.now() >= deadline) {
      break;
    }
    const leaseId = randomUUID();
    const [claimed] = await db
      .update(managedMailRuleBackfill)
      .set({
        leaseId,
        leasedUntil: new Date(Date.now() + 300_000),
        status: "running",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(managedMailRuleBackfill.id, job.id),
          inArray(managedMailRuleBackfill.status, ["pending", "running"]),
          or(
            isNull(managedMailRuleBackfill.leasedUntil),
            lt(managedMailRuleBackfill.leasedUntil, new Date())
          )
        )
      )
      .returning();
    if (claimed === undefined) {
      continue;
    }
    const owned = and(
      eq(managedMailRuleBackfill.id, job.id),
      eq(managedMailRuleBackfill.leaseId, leaseId),
      eq(managedMailRuleBackfill.status, "running")
    );
    let current = claimed;
    let ruleError: Error | undefined;
    try {
      const definition = managedRuleSnapshotSchema.safeParse(
        current.definition
      ).data;
      if (definition === undefined) {
        throw new Error(
          "The approved rule could not be loaded. Review a new historical run."
        );
      }
      if (
        definition.approvedMatchCount === undefined &&
        definition.actions.some(
          (action) =>
            action.kind === "forward" ||
            (action.kind === "move" && action.destination !== "inbox")
        )
      ) {
        throw new Error(
          "Review and approve this historical run before processing more messages."
        );
      }
      const cutoff = definition.scopeCutoff
        ? new Date(definition.scopeCutoff)
        : current.createdAt;
      if (job.provider === "gmail") {
        const { processGmailRuleBackfill } =
          await import("../../gmail-sync/rule-backfill");
        await processGmailRuleBackfill({
          cutoff,
          deadline,
          definition,
          job: current,
          owned,
        });
        continue;
      }
      while (Date.now() < deadline) {
        const [renewed] = await db
          .update(managedMailRuleBackfill)
          .set({
            leasedUntil: new Date(Date.now() + 300_000),
            startedAt: current.startedAt ?? new Date(),
            updatedAt: new Date(),
          })
          .where(owned)
          .returning();
        if (renewed === undefined) {
          break;
        }
        current = renewed;
        const [message] = await db
          .select({ id: managedMailMessage.id })
          .from(managedMailMessage)
          .where(
            and(
              eq(managedMailMessage.mailboxId, current.mailboxId),
              eq(managedMailMessage.direction, "inbound"),
              current.cursor
                ? gt(managedMailMessage.id, current.cursor)
                : undefined,
              lte(managedMailMessage.createdAt, cutoff)
            )
          )
          .orderBy(asc(managedMailMessage.id))
          .limit(1);
        if (message === undefined) {
          await db
            .update(managedMailRuleBackfill)
            .set({
              completedAt: new Date(),
              status: "completed",
              updatedAt: new Date(),
            })
            .where(owned);
          break;
        }
        const result = await applyManagedRulesToMessage({
          allowMatch:
            definition.approvedMatchCount === undefined ||
            current.matchedCount < definition.approvedMatchCount,
          mailboxId: current.mailboxId,
          messageId: message.id,
          now: cutoff,
          ruleId: current.ruleId,
          snapshot: definition,
        });
        if (result.error !== null) {
          ruleError = new Error(result.error);
          throw ruleError;
        }
        const [updated] = await db
          .update(managedMailRuleBackfill)
          .set({
            cursor: message.id,
            lastError: null,
            matchedCount: current.matchedCount + Number(result.matched),
            processedCount: current.processedCount + 1,
            updatedAt: new Date(),
            updatedCount: current.updatedCount + Number(result.matched),
          })
          .where(owned)
          .returning();
        if (updated === undefined) {
          break;
        }
        current = updated;
      }
    } catch (error) {
      if (ruleError === undefined || error !== ruleError) {
        reportMailFailure(error, "managed-mail:rule-backfill");
      }
      await db
        .update(managedMailRuleBackfill)
        .set({
          errorCount: sql`${managedMailRuleBackfill.errorCount} + 1`,
          lastError: (error instanceof Error
            ? error.message
            : "Rule execution failed."
          ).slice(0, 2000),
          status: "failed",
          updatedAt: new Date(),
        })
        .where(owned);
    } finally {
      await db
        .update(managedMailRuleBackfill)
        .set({ leaseId: null, leasedUntil: null })
        .where(
          and(
            eq(managedMailRuleBackfill.id, job.id),
            eq(managedMailRuleBackfill.leaseId, leaseId)
          )
        );
    }
  }
};
