import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { managedMailRuleBackfill as jobs } from "@quieter/database/schema";
import { getMessageWithDetails, isGmailServiceError } from "@quieter/gmail";
import type { CapturedMailSnapshot } from "@quieter/mail/capture";
import { and, gt } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { runAuthorizedGmailMailbox } from "../gmail-mailbox-access";
import { writeGmailCapturedMessage } from "../mail-capture";
import type { ManagedRuleSnapshot } from "../managed-mail/rules/snapshot";
import { getGmailRulePage, matchesGmailRule } from "./rule-matching";
import { applyGmailRules } from "./rules";

export const processGmailRuleBackfill = async ({
  job,
  definition,
  cutoff,
  deadline,
  owned,
}: {
  job: typeof jobs.$inferSelect;
  definition: ManagedRuleSnapshot;
  cutoff: Date;
  deadline: number;
  owned: SQL | undefined;
}) => {
  const { mailboxId } = job;
  const userId = definition.ownerUserId;
  if (!userId || definition.id !== job.ruleId || !owned) {
    throw new ORPCError("CONFLICT", {
      message: "Review the rule and start a new run.",
    });
  }
  const assertWorkActive = async () => {
    const [active] = await db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(owned, gt(jobs.leasedUntil, new Date())));
    if (active === undefined) {
      throw new ORPCError("CONFLICT", {
        message: "The historical run is no longer active.",
      });
    }
  };
  let { cursor, matchedCount, processedCount, updatedCount } = job;
  while (Date.now() < deadline) {
    const page = await getGmailRulePage(
      db,
      mailboxId,
      definition,
      cutoff,
      cursor,
      job.id
    );
    if (page.length === 0) {
      await db
        .update(jobs)
        .set({
          completedAt: new Date(),
          status: "completed",
          updatedAt: new Date(),
        })
        .where(owned);
      return;
    }
    for (const entry of page) {
      const { snapshot } = entry;
      const matches = matchesGmailRule({ definition, now: cutoff, ...entry });
      if (matches) {
        await assertWorkActive();
        const allowMatch = matchedCount < (definition.approvedMatchCount ?? 0);
        const applied = await runAuthorizedGmailMailbox(
          { mailboxId, userId },
          async (accessToken) => {
            let live: CapturedMailSnapshot | undefined;
            try {
              await getMessageWithDetails(
                accessToken,
                snapshot.id,
                undefined,
                (current) => {
                  live = current;
                }
              );
            } catch (error) {
              if (isGmailServiceError(error) && error.status === 404) {
                return false;
              }
              throw error;
            }
            if (!live || live.id !== snapshot.id) {
              return false;
            }
            const result = await applyGmailRules(
              {
                accessToken,
                assertWorkActive,
                mailboxId,
                snapshot: live,
                userId,
              },
              {
                allowMatch,
                backfillId: job.id,
                definition,
                now: cutoff,
              }
            );
            await writeGmailCapturedMessage({
              mailboxId,
              snapshot: result.snapshot,
              source: "history",
            });
            return result.matched;
          }
        );
        if (applied) {
          matchedCount += 1;
          updatedCount += 1;
        }
      }
      processedCount += 1;
      cursor = snapshot.id;
      if (matches || entry === page.at(-1) || Date.now() >= deadline) {
        const [updated] = await db
          .update(jobs)
          .set({
            cursor,
            matchedCount,
            processedCount,
            startedAt: job.startedAt ?? new Date(),
            updatedAt: new Date(),
            updatedCount,
          })
          .where(owned)
          .returning({ id: jobs.id });
        if (updated === undefined || Date.now() >= deadline) {
          return;
        }
      }
    }
  }
};
