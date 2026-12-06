import { ORPCError } from "@orpc/server";
import type { DatabaseExecutor } from "@quieter/database/client";
import type { BulkMailAction, BulkMailScope } from "@quieter/mail/bulk-jobs";
import {
  getMailSearchIssue,
  parseMailSearchExpression,
} from "@quieter/mail/search-expression";

export type BulkMailProviderContext = {
  mailboxId: string;
  userId: string;
  provider: "gmail" | "managed";
  emailAddress: string;
};

export type BulkMailTarget = { id: string; threadId?: string };

export type BulkMailProviderPlan = {
  context: BulkMailProviderContext;
  action: BulkMailAction;
  scope: BulkMailScope;
  cutoffAt: Date;
};

export type BulkMailProviderPage = {
  targets: BulkMailTarget[];
  nextCursor: string | null;
  gmailHistoryId?: string;
  unavailable?: number;
};

export type BulkMailProviderBatch = BulkMailProviderPlan & {
  beforeWrite: (
    database?: DatabaseExecutor,
    attemptCount?: number
  ) => Promise<void>;
  leaseUntil: Date;
  targets: BulkMailTarget[];
  gmailHistoryId?: string | null;
  restoreHistoryId?: string;
};

export type BulkMailBatchOutcome = {
  changed: number;
  skipped: number;
  failed: number;
  uncertain: number;
};

export type BulkMailBatchResult =
  | BulkMailBatchOutcome
  | { restoreHistoryId: string };

export class BulkMailWriteUnavailableError extends Error {
  override name = "BulkMailWriteUnavailableError";
}

export const getBulkMailActionLabelIds = (action: BulkMailAction) =>
  action.kind === "add-labels" || action.kind === "remove-labels"
    ? [...new Set(action.labelIds)]
    : [];

export const protectsBulkMailPlacement = (action: BulkMailAction) =>
  action.kind === "done" ||
  action.kind === "return-to-inbox" ||
  action.kind === "move-spam" ||
  action.kind === "move-trash" ||
  action.kind === "restore";

export const getBulkMailSearch = ({ context, scope }: BulkMailProviderPlan) => {
  const issue = getMailSearchIssue(scope.query, [context.provider], undefined, {
    strict: true,
  });
  if (issue !== null) {
    throw new ORPCError("BAD_REQUEST", { message: issue });
  }
  return parseMailSearchExpression(scope.query);
};
