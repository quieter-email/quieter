import { ORPCError } from "@orpc/server";

import {
  applyGmailBulkMailBatch,
  isFastGmailBulkDone,
  planGmailBulkMailPage,
  validateGmailBulkMailPlan,
} from "./bulk-job-provider-gmail";
import {
  applyManagedBulkMailBatch,
  planManagedBulkMailPage,
  validateManagedBulkMailPlan,
} from "./bulk-job-provider-managed";
import { getBulkMailSearch } from "./bulk-job-provider-model";
import type {
  BulkMailBatchResult,
  BulkMailProviderBatch,
  BulkMailProviderPage,
  BulkMailProviderPlan,
} from "./bulk-job-provider-model";

export { getBulkMailGmailBaseline } from "./bulk-job-provider-gmail";

export type {
  BulkMailBatchOutcome,
  BulkMailBatchResult,
  BulkMailProviderBatch,
  BulkMailProviderContext,
  BulkMailProviderPage,
  BulkMailProviderPlan,
  BulkMailTarget,
} from "./bulk-job-provider-model";

export const getBulkMailProviderBatchSize = (input: BulkMailProviderPlan) => {
  if (input.context.provider === "managed") {
    return 50;
  }
  if (
    input.action.kind === "move-trash" ||
    input.action.kind === "restore" ||
    input.scope.folder === "done"
  ) {
    return 1;
  }
  return isFastGmailBulkDone(input) ? 200 : 3;
};

export const getBulkMailGmailApplyQuotaUnits = (
  input: BulkMailProviderPlan
) => {
  if (isFastGmailBulkDone(input)) {
    // Include enough for a bounded per-message fallback when history expires.
    return 122;
  }
  if (input.action.kind === "mark-important") {
    return 365;
  }
  if (input.action.kind === "move-trash") {
    return input.scope.folder === "done" ? 105 : 65;
  }
  return input.action.kind === "restore" ? 65 : 175;
};

export const getBulkMailProviderTargetLimit = (input: BulkMailProviderPlan) => {
  const { action, context, scope } = input;
  if (action.kind === "move-trash" || action.kind === "restore") {
    return context.provider === "gmail" ? 500 : 10_000;
  }
  return context.provider === "gmail" &&
    (scope.selection === "conversations" || !isFastGmailBulkDone(input))
    ? 25_000
    : 1_000_000;
};

export const validateBulkMailPlan = async (input: BulkMailProviderPlan) => {
  const { action, context, scope } = input;
  const recoveryFolder = scope.folder === "spam" || scope.folder === "trash";
  if (
    recoveryFolder !==
    (action.kind === "restore" || action.kind === "delete-permanently")
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Messages in Spam or Trash can only be restored or deleted permanently, and only messages in those folders can.",
    });
  }
  if (
    (action.kind === "done" &&
      (scope.folder === "done" || scope.folder === "sent")) ||
    (action.kind === "mark-important" && scope.folder === "sent") ||
    (action.kind === "return-to-inbox" &&
      (scope.folder === "inbox" || scope.folder === "sent"))
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose a folder with messages this action can change.",
    });
  }

  if (action.kind === "move-spam" && scope.folder !== "inbox") {
    throw new ORPCError("BAD_REQUEST", {
      message: "Choose Inbox to mark matching messages as spam.",
    });
  }

  getBulkMailSearch(input);
  if (context.provider === "gmail") {
    await validateGmailBulkMailPlan(input);
  } else {
    await validateManagedBulkMailPlan(input);
  }
};

export const planBulkMailPage = async (
  input: BulkMailProviderPlan & { cursor: string | null }
): Promise<BulkMailProviderPage> =>
  input.context.provider === "gmail"
    ? await planGmailBulkMailPage(input)
    : await planManagedBulkMailPage(input);

export const applyBulkMailBatch = async (
  input: BulkMailProviderBatch
): Promise<BulkMailBatchResult> => {
  if (input.targets.length > getBulkMailProviderBatchSize(input)) {
    throw new Error("Bulk mail batch exceeds its provider limit.");
  }
  if (input.targets.length === 0) {
    return { changed: 0, failed: 0, skipped: 0, uncertain: 0 };
  }
  return input.context.provider === "gmail"
    ? await applyGmailBulkMailBatch(input)
    : await applyManagedBulkMailBatch(input);
};
