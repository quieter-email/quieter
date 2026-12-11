import { ORPCError } from "@orpc/server";
import {
  getGmailCapturedSnapshot,
  GmailBackgroundQuotaDeferredError,
  isGmailRateLimitedError,
  isGmailServiceError,
  listGmailMessageIds,
} from "@quieter/gmail";
import {
  SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES,
  SEMANTIC_MAIL_BACKFILL_MS,
} from "@quieter/mail/search";

import { runAuthorizedGmailMailbox } from "./gmail-mailbox-access";
import { writeGmailCapturedMessage } from "./mail-capture";
import { assertAccessibleMailbox } from "./mailbox/service";

const BACKFILL_CURSOR_PREFIX = "backfill:";

export type MailImportPhase =
  | "access"
  | "authorize"
  | "list"
  | "reserve"
  | "read"
  | "capture";

type SemanticMailImportPage = {
  admittedCount: number;
  pageToken: string | null;
  pendingIds: string[];
};

export const advanceSemanticMailImport = async (
  input: SemanticMailImportPage & {
    mailboxId: string;
    onInterrupted?: (pendingIds: string[]) => void;
    onPhase?: (phase: MailImportPhase) => void;
    reservePage: (page: {
      pageToken: string;
      pendingIds: string[];
    }) => Promise<Pick<SemanticMailImportPage, "admittedCount" | "pendingIds">>;
    signal?: AbortSignal;
    startedAt: Date;
    userId: string;
  }
): Promise<SemanticMailImportPage & { complete: boolean }> => {
  input.signal?.throwIfAborted();
  input.onPhase?.("access");
  const mailbox = await assertAccessibleMailbox(input);
  if (mailbox.provider !== "gmail") {
    throw new ORPCError("BAD_REQUEST", {
      message: "This mailbox does not need a mail search import.",
    });
  }
  if (
    input.admittedCount >= SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES &&
    input.pendingIds.length === 0
  ) {
    return {
      admittedCount: input.admittedCount,
      complete: true,
      pageToken: null,
      pendingIds: [],
    };
  }
  let checkpoint: SemanticMailImportPage = {
    admittedCount: input.admittedCount,
    pageToken: input.pageToken,
    pendingIds: input.pendingIds,
  };
  let completedCount = 0;
  try {
    input.onPhase?.("authorize");
    return await runAuthorizedGmailMailbox(input, async (accessToken) => {
      const startedAt = input.startedAt.getTime();
      const cutoff = startedAt - SEMANTIC_MAIL_BACKFILL_MS;
      // Old cursors belong to a different Gmail query.
      const cursor =
        checkpoint.pageToken?.startsWith(BACKFILL_CURSOR_PREFIX) === true
          ? checkpoint.pageToken.slice(BACKFILL_CURSOR_PREFIX.length)
          : null;
      const resumingPage = cursor !== null && checkpoint.pendingIds.length > 0;
      let messageIds = checkpoint.pendingIds;
      let nextPageToken = cursor ?? "";
      let { admittedCount } = checkpoint;
      if (!resumingPage) {
        try {
          input.onPhase?.("list");
          const page = await listGmailMessageIds(accessToken, {
            includeSpamTrash: false,
            maxResults: 50,
            pageToken: cursor || undefined,
            query: `after:${Math.floor(cutoff / 1000) - 1} before:${Math.floor(startedAt / 1000) + 1} -in:drafts -in:spam -in:trash`,
            signal: input.signal,
          });
          ({ messageIds } = page);
          nextPageToken = page.nextPageToken ?? "";
        } catch (error) {
          if (cursor && isGmailServiceError(error) && error.status === 400) {
            return {
              admittedCount,
              complete: false,
              pageToken: null,
              pendingIds: [],
            };
          }
          throw error;
        }
        if (messageIds.length > 0) {
          const pageToken = `${BACKFILL_CURSOR_PREFIX}${nextPageToken}`;
          input.onPhase?.("reserve");
          const reservation = await input.reservePage({
            pageToken,
            pendingIds: messageIds,
          });
          checkpoint = { ...reservation, pageToken };
          ({ admittedCount, pendingIds: messageIds } = checkpoint);
        }
      }
      const batch = messageIds.slice(0, 25);
      while (completedCount < batch.length) {
        input.signal?.throwIfAborted();
        const group = batch.slice(completedCount, completedCount + 5);
        input.onPhase?.("read");
        const snapshots = await Promise.allSettled(
          group.map(async (messageId) => {
            try {
              return await getGmailCapturedSnapshot(
                accessToken,
                messageId,
                input.signal
              );
            } catch (error) {
              if (isGmailServiceError(error) && error.status === 404) {
                return null;
              }
              throw error;
            }
          })
        );
        input.signal?.throwIfAborted();
        input.onPhase?.("access");
        await assertAccessibleMailbox(input);
        input.onPhase?.("capture");
        for (const result of snapshots) {
          const snapshot = result.status === "fulfilled" ? result.value : null;
          const internalDate = snapshot?.internalDate ?? "";
          if (
            snapshot !== null &&
            /^[0-9]{1,15}$/u.test(internalDate) &&
            Number(internalDate) >= cutoff &&
            Number(internalDate) <= startedAt &&
            !snapshot.labelIds.some((label) =>
              ["DRAFT", "SPAM", "TRASH"].includes(label)
            )
          ) {
            await writeGmailCapturedMessage({
              mailboxId: input.mailboxId,
              snapshot,
              source: "search",
            });
          }
        }
        const failed = snapshots.find((result) => result.status === "rejected");
        if (failed?.status === "rejected") {
          input.onPhase?.("read");
          throw failed.reason;
        }
        completedCount += snapshots.length;
      }
      const pendingIds = messageIds.slice(batch.length);
      const complete =
        pendingIds.length === 0 &&
        (admittedCount >= SEMANTIC_MAIL_BACKFILL_MAX_MESSAGES ||
          !nextPageToken);
      return {
        admittedCount,
        complete,
        pageToken: complete
          ? null
          : `${BACKFILL_CURSOR_PREFIX}${nextPageToken}`,
        pendingIds,
      };
    });
  } catch (error) {
    if (completedCount > 0) {
      input.onInterrupted?.(checkpoint.pendingIds.slice(completedCount));
    }
    input.signal?.throwIfAborted();
    if (
      error instanceof ORPCError ||
      error instanceof GmailBackgroundQuotaDeferredError ||
      isGmailRateLimitedError(error)
    ) {
      throw error;
    }
    throw new Error(
      "Mail search preparation could not finish. It will retry.",
      { cause: error }
    );
  }
};
