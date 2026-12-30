import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import { mailHistoryRun } from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { getMessageWithDetails, isGmailServiceError } from "@quieter/gmail";
import { and, eq, gt, sql } from "drizzle-orm";

import { runAuthorizedGmailMailbox } from "./gmail-mailbox-access";
import { processAutoLabelMessage } from "./gmail-sync/message";
import { createGmailAutomationRuntime } from "./gmail-sync/work";
import { mailAutomationAiRuntimeEnabled } from "./mail-automation/ai-budget";
import { processOlderMailImportance } from "./mail-importance";
import { assertAccessibleMailbox } from "./mailbox/service";
import {
  getManagedAutoLabelCandidates,
  processManagedAutoLabelMessage,
} from "./managed-mail/automation";

type HistoryAutomation = {
  mailboxId: string;
  userId: string;
  provider: "managed" | "gmail";
  messageId: string;
  leaseToken: string;
  mailHistoryRunId: string;
  feature: "importance" | "autoLabel";
};

const activeRun = async (input: HistoryAutomation) => {
  const box = await assertAccessibleMailbox(input);
  if (
    !box.capabilities.canManageLabels ||
    !box.organizationId ||
    box.provider !== input.provider
  ) {
    throw new ORPCError("FORBIDDEN");
  }
  const [run] = await db
    .select({ id: mailHistoryRun.id })
    .from(mailHistoryRun)
    .where(
      and(
        eq(mailHistoryRun.id, input.mailHistoryRunId),
        eq(mailHistoryRun.mailboxId, input.mailboxId),
        eq(mailHistoryRun.userId, input.userId),
        eq(mailHistoryRun.organizationId, box.organizationId),
        eq(mailHistoryRun.state, "running"),
        sql`${mailHistoryRun.items} -> ${mailHistoryRun.processed} ->> 'id' = ${input.messageId}`,
        sql`${mailHistoryRun.items} -> ${mailHistoryRun.processed} -> 'features' ? ${input.feature}`,
        eq(mailHistoryRun.leaseToken, input.leaseToken),
        gt(
          mailHistoryRun.leaseExpiresAt,
          sql`timezone('UTC',clock_timestamp())`
        )
      )
    )
    .limit(1);
  if (run === undefined) {
    throw new ORPCError("CONFLICT", {
      message: "Older mail processing is no longer active.",
    });
  }
  return box.organizationId;
};

export const processOlderMailAutomation = async (input: HistoryAutomation) => {
  if (!mailAutomationAiRuntimeEnabled()) {
    throw new ORPCError("FORBIDDEN", {
      message: "AI automation is disabled in this environment.",
    });
  }
  const organizationId = await activeRun(input);
  const assertWorkActive = async () => {
    await activeRun(input);
  };
  if (input.feature === "importance") {
    await processOlderMailImportance({
      ...input,
      assertWorkActive,
      organizationId,
    });
    return;
  }
  if (input.provider === "managed") {
    const outcome = await processManagedAutoLabelMessage({
      ...input,
      assertWorkActive,
      autoLabelContext: await getManagedAutoLabelCandidates(input),
      organizationId,
    });
    if (outcome.status !== "complete") {
      throw new ORPCError("CONFLICT", {
        message: "This email is already being labeled.",
      });
    }
    return;
  }

  if (
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local" &&
    serverEnv.QUIETER_LOCAL_PROVIDER_MODE !== "write"
  ) {
    throw new ORPCError("FORBIDDEN", {
      message: "This environment cannot update Gmail labels.",
    });
  }
  await runAuthorizedGmailMailbox(input, async (accessToken) => {
    const outcome = await processAutoLabelMessage({
      ...createGmailAutomationRuntime({
        ...input,
        accessToken,
        organizationId,
      }),
      accessToken,
      assertWorkActive,
      attempt: {
        application: "not_reached",
        failedStage: null,
        outcome: "error",
        path: "unresolved",
        providerMutationCount: 0,
        retryReason: null,
        stages: {},
      },
      gmailMessageId: input.messageId,
      loadMessage: async () => {
        try {
          return await getMessageWithDetails(accessToken, input.messageId);
        } catch (error) {
          if (isGmailServiceError(error) && error.status === 404) {
            return null;
          }
          throw error;
        }
      },
      mailHistoryLeaseToken: input.leaseToken,
      mailHistoryRunId: input.mailHistoryRunId,
      mailboxId: input.mailboxId,
      userId: input.userId,
    });
    if (outcome.status !== "complete") {
      throw new ORPCError("CONFLICT", {
        message: "Could not finish labeling this email.",
      });
    }
  });
};
