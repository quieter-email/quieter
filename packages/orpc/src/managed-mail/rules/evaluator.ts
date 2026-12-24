import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  mailbox,
  mailPlacementOperation,
  mailSnooze,
  managedMailAttachment,
  managedMailLabel,
  managedMailMessage,
  managedMailMessageLabel,
  managedMailRule,
  managedMailRuleApplication,
  managedMailRuleRun,
} from "@quieter/database/schema";
import {
  composeHtmlHasVisibleContent,
  escapeComposeHtml,
} from "@quieter/mail/compose/body-html";
import {
  composeMessageEnvelopeSchema,
  splitMailAddressList,
} from "@quieter/mail/compose/schema";
import { pickReplySenderAddress } from "@quieter/mail/compose/sender";
import { managedMailboxRuleConditionGroupSchema } from "@quieter/mail/mailbox-organization";
import type { ManagedMailboxRuleAction } from "@quieter/mail/mailbox-organization";
import { parseRawMailAttachments } from "@quieter/mail/raw-message";
import { structuredMailSearchSchema } from "@quieter/mail/search";
import { MAIL_SNOOZE_LIVE_STATUSES } from "@quieter/mail/snooze";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { reportMailFailure } from "../../mail-failure";
import { publishMailboxChange } from "../../mailbox-changes";
import { getMailboxSenderDomain } from "../../mailbox/sender";
import { appendManagedMailboxContentChange } from "../changes";
import { updateManagedMessageLabelAssignments } from "../labels/repository";
import { getManagedDeliveredTo } from "../messages/delivery-address";
import { readRawMailObject } from "../messages/raw-object";
import { sendManagedMailboxMessage } from "../messages/send";
import { matchesManagedMailRule } from "../search/evaluator";
import {
  getManagedRuleEffectRevision,
  managedRuleSnapshotSchema,
  snapshotManagedRule,
} from "./snapshot";
import type { ManagedRuleSnapshot } from "./snapshot";

type ManagedMessageRecord = typeof managedMailMessage.$inferSelect;
type ManagedAttachmentRecord = Pick<
  typeof managedMailAttachment.$inferSelect,
  "fileName" | "normalizedFileName"
>;
const actionResultsSchema = z.array(
  z.object({
    kind: z.enum([
      "set-read",
      "move",
      "set-labels",
      "forward",
      "stop-processing",
    ]),
    message: z.string().optional(),
    status: z.enum(["applied", "skipped"]),
  })
);
type ActionResults = z.infer<typeof actionResultsSchema>;

const matchesRuleConditions = (input: {
  attachments: readonly ManagedAttachmentRecord[];
  customLabelIds: readonly string[];
  customLabelNames: readonly string[];
  message: ManagedMessageRecord;
  matchMode: "all" | "any";
  search: unknown;
  conditionGroups: unknown;
  now?: Date;
}) => {
  const search = structuredMailSearchSchema.parse(input.search);
  const mainMatch = matchesManagedMailRule({
    attachments: input.attachments,
    customLabelIds: input.customLabelIds,
    customLabelNames: input.customLabelNames,
    matchMode: input.matchMode,
    message: input.message,
    now: input.now,
    search,
  });
  const groups = managedMailboxRuleConditionGroupSchema
    .array()
    .parse(input.conditionGroups ?? []);
  if (groups.length === 0) {
    return mainMatch;
  }

  return (
    mainMatch &&
    groups.every((group) =>
      matchesManagedMailRule({
        attachments: input.attachments,
        customLabelIds: input.customLabelIds,
        customLabelNames: input.customLabelNames,
        matchMode: group.matchMode,
        message: input.message,
        now: input.now,
        search: group.search,
      })
    )
  );
};

const createForwardMessage = async (input: {
  action: Extract<ManagedMailboxRuleAction, { kind: "forward" }>;
  localId: string;
  message: ManagedMessageRecord;
  ruleId: string;
}) => {
  const [selectedMailbox] = await db
    .select({ emailAddress: mailbox.emailAddress })
    .from(mailbox)
    .where(eq(mailbox.id, input.message.mailboxId))
    .limit(1);
  const mailboxAddress = selectedMailbox?.emailAddress ?? "";
  const senderDomain = mailboxAddress.startsWith("*@")
    ? await getMailboxSenderDomain(input.message.mailboxId)
    : null;
  const senderAddress =
    senderDomain === null
      ? undefined
      : pickReplySenderAddress({
          cc: splitMailAddressList(input.message.cc ?? undefined),
          deliveredTo: getManagedDeliveredTo(input.message.headers),
          from: input.message.from,
          isOutbound: input.message.direction === "outbound",
          mailboxAddress,
          senderDomain,
          to: splitMailAddressList(input.message.to ?? undefined),
        });
  const subject = input.message.subject?.trim() || "(No subject)";
  const text = (input.message.bodyText ?? input.message.snippet ?? "").trim();
  const bodyHtml = input.message.bodyHtml ?? "";
  const forwardedHtml = composeHtmlHasVisibleContent(bodyHtml)
    ? bodyHtml
    : `<p>${escapeComposeHtml(text).replaceAll("\n", "<br>")}</p>`;
  const attachments: z.infer<
    typeof composeMessageEnvelopeSchema
  >["attachments"] = [];
  const inlineImages: z.infer<
    typeof composeMessageEnvelopeSchema
  >["inlineImages"] = [];
  const originalAttachments = input.action.includeAttachments
    ? await parseRawMailAttachments(await readRawMailObject(input.message))
    : [];
  for (const [index, attachment] of originalAttachments.entries()) {
    const file = new File(
      [Uint8Array.from(attachment.content).buffer],
      attachment.fileName,
      { type: attachment.mimeType }
    );
    const metadata = {
      file,
      id: `${input.localId}:${index}`,
      mimeType: attachment.mimeType,
      name: attachment.fileName,
      size: file.size,
    };
    if (attachment.inline && attachment.contentId) {
      inlineImages.push({
        ...metadata,
        contentId: attachment.contentId,
        isInline: true,
      });
    } else {
      attachments.push({ ...metadata, isInline: false });
    }
  }
  return composeMessageEnvelopeSchema.parse({
    attachments,
    bodyHtml: `<p>---------- Forwarded message ----------</p><p><strong>From:</strong> ${escapeComposeHtml(input.message.from)}<br><strong>Subject:</strong> ${escapeComposeHtml(subject)}</p>${forwardedHtml}`,
    bodyText: [
      "---------- Forwarded message ----------",
      `From: ${input.message.from}`,
      `Subject: ${subject}`,
      "",
      text,
    ].join("\n"),
    headers: [{ name: "X-Quieter-Rule-Forwarded", value: input.ruleId }],
    inlineImages,
    localId: input.localId,
    recipients: { bcc: "", cc: "", to: input.action.recipients.join(", ") },
    replyContext: null,
    saveStatus: "idle",
    senderAddress,
    subject: subject.toLowerCase().startsWith("fwd:")
      ? subject
      : `Fwd: ${subject}`,
    updatedAt: Date.now(),
  });
};

const prepareRuleRun = async (input: {
  mailboxId: string;
  messageId: string;
  reapply: boolean;
  allowMatch?: boolean;
  now?: Date;
  rule: ManagedRuleSnapshot;
}) =>
  await db.transaction(async (tx) => {
    const [message] = await tx
      .select()
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.id, input.messageId),
          eq(managedMailMessage.mailboxId, input.mailboxId)
        )
      )
      .for("update");
    if (message === undefined || message.direction !== "inbound") {
      return null;
    }
    const prior = await tx
      .select()
      .from(managedMailRuleRun)
      .where(
        and(
          eq(managedMailRuleRun.ruleId, input.rule.id),
          eq(managedMailRuleRun.messageId, input.messageId)
        )
      )
      .orderBy(asc(managedMailRuleRun.createdAt));
    const existing = input.reapply
      ? prior.find((candidate) => {
          if (candidate.revision === input.rule.revision) {
            return true;
          }
          const snapshot = managedRuleSnapshotSchema.safeParse(
            candidate.definition
          ).data;
          return (
            snapshot !== undefined &&
            getManagedRuleEffectRevision(snapshot) ===
              getManagedRuleEffectRevision(input.rule)
          );
        })
      : prior[0];
    if (existing !== undefined) {
      if (
        existing.matched &&
        input.allowMatch === false &&
        !existing.completedAt
      ) {
        throw new ORPCError("CONFLICT", {
          message:
            "More messages matched than were approved. Preview the rule again.",
        });
      }
      return existing;
    }

    // Historical applications have no immutable send identity. Never replay an uncertain forward.
    const [legacy] = await tx
      .select()
      .from(managedMailRuleApplication)
      .where(
        and(
          eq(managedMailRuleApplication.ruleId, input.rule.id),
          eq(managedMailRuleApplication.messageId, input.messageId)
        )
      )
      .limit(1);
    if (legacy !== undefined) {
      if (legacy.error) {
        throw new ORPCError("CONFLICT", {
          message:
            "An earlier rule attempt needs review before this message can be processed again.",
        });
      }
      if (
        !input.reapply ||
        actionResultsSchema
          .parse(legacy.actionResults ?? [])
          .some((result) => result.kind === "forward")
      ) {
        return {
          legacyMatched: legacy.matched,
          legacyStop:
            legacy.matched &&
            actionResultsSchema
              .parse(legacy.actionResults ?? [])
              .some((result) => result.kind === "stop-processing"),
        };
      }
    }
    const attachments = await tx
      .select({
        fileName: managedMailAttachment.fileName,
        normalizedFileName: managedMailAttachment.normalizedFileName,
      })
      .from(managedMailAttachment)
      .where(eq(managedMailAttachment.messageId, input.messageId));
    const labels = await tx
      .select({
        id: managedMailLabel.id,
        name: managedMailLabel.normalizedName,
      })
      .from(managedMailMessageLabel)
      .innerJoin(
        managedMailLabel,
        eq(managedMailLabel.id, managedMailMessageLabel.labelId)
      )
      .where(eq(managedMailMessageLabel.messageId, input.messageId));
    const matched = matchesRuleConditions({
      attachments,
      conditionGroups: input.rule.conditionGroups,
      customLabelIds: labels.map((label) => label.id),
      customLabelNames: labels.map((label) => label.name),
      matchMode: input.rule.matchMode,
      message,
      now: input.now,
      search: input.rule.search,
    });
    if (matched && input.allowMatch === false) {
      throw new ORPCError("CONFLICT", {
        message:
          "More messages matched than were approved. Preview the rule again.",
      });
    }
    const now = new Date();
    const [run] = await tx
      .insert(managedMailRuleRun)
      .values({
        actionResults: [],
        completedAt: matched ? null : now,
        createdAt: now,
        definition: input.rule,
        id: randomUUID(),
        mailboxId: input.mailboxId,
        matched,
        messageId: input.messageId,
        revision: input.rule.revision,
        ruleId: input.rule.id,
        updatedAt: now,
      })
      .returning();
    return run;
  });

type PendingForward = {
  action: Extract<ManagedMailboxRuleAction, { kind: "forward" }>;
  actionResults: ActionResults;
  message: ManagedMessageRecord;
  ownerUserId: string | null;
  ruleId: string;
};

const advanceRuleRun = async (
  run: typeof managedMailRuleRun.$inferSelect
): Promise<PendingForward | null> => {
  const result = await db.transaction(async (tx) => {
    const [message] = await tx
      .select()
      .from(managedMailMessage)
      .where(
        and(
          eq(managedMailMessage.id, run.messageId),
          eq(managedMailMessage.mailboxId, run.mailboxId)
        )
      )
      .for("update");
    if (message === undefined) {
      return null;
    }
    const [current] = await tx
      .select()
      .from(managedMailRuleRun)
      .where(eq(managedMailRuleRun.id, run.id));
    if (current === undefined || current.completedAt !== null) {
      return null;
    }
    const [rule] = await tx
      .select({ enabled: managedMailRule.enabled })
      .from(managedMailRule)
      .where(
        and(
          eq(managedMailRule.id, run.ruleId),
          eq(managedMailRule.mailboxId, run.mailboxId)
        )
      );
    if (!rule?.enabled) {
      throw new ORPCError("CONFLICT", {
        message:
          "This rule was disabled before its remaining actions finished.",
      });
    }
    const definition = managedRuleSnapshotSchema.parse(current.definition);
    const results = actionResultsSchema.parse(current.actionResults);
    if (
      results.some(
        (actionResult, index) =>
          actionResult.kind !== definition.actions[index]?.kind
      )
    ) {
      throw new Error("Stored rule results do not match their definition.");
    }
    let forward: PendingForward | null = null;
    let changed = false;
    for (const action of definition.actions.slice(results.length)) {
      if (action.kind === "forward") {
        if (
          message.headers.some(
            (header) => header.name.toLowerCase() === "x-quieter-rule-forwarded"
          )
        ) {
          reportMailFailure(null, "managed-mail:forward-loop-skipped");
          results.push({
            kind: action.kind,
            message:
              "Skipped a message already forwarded by an automatic rule.",
            status: "skipped",
          });
          continue;
        }
        forward = {
          action,
          actionResults: [...results],
          message,
          ownerUserId: definition.ownerUserId,
          ruleId: definition.id,
        };
        break;
      }
      if (action.kind === "set-read") {
        await tx
          .update(managedMailMessage)
          .set({ isRead: action.read, updatedAt: new Date() })
          .where(eq(managedMailMessage.id, message.id));
        message.isRead = action.read;
        changed = true;
      } else if (action.kind === "move") {
        const mailboxState = (
          {
            inbox: "active",
            spam: "spam",
            trash: "trash",
          } as const
        )[action.destination];
        const movedAt = new Date();
        await tx
          .update(managedMailMessage)
          .set({ mailboxState, updatedAt: movedAt })
          .where(eq(managedMailMessage.id, message.id));
        await tx
          .select({ id: mailbox.id })
          .from(mailbox)
          .where(eq(mailbox.id, run.mailboxId))
          .for("no key update");
        await tx
          .update(mailSnooze)
          .set({
            code: "newer_intent",
            leaseToken: null,
            leaseUntil: null,
            message: null,
            nextWakeAt: null,
            status: "superseded",
            updatedAt: movedAt,
            version: sql`${mailSnooze.version} + 1`,
          })
          .where(
            and(
              eq(mailSnooze.mailboxId, run.mailboxId),
              eq(mailSnooze.threadId, message.threadId),
              inArray(mailSnooze.status, MAIL_SNOOZE_LIVE_STATUSES),
              mailboxState === "active"
                ? undefined
                : sql`${mailSnooze.hiddenMessageIds} @> ${JSON.stringify([message.id])}::jsonb`
            )
          );
        await tx
          .update(mailPlacementOperation)
          .set({
            code: "newer_intent",
            message:
              "A newer action changed this conversation. Refresh to see its current state.",
            status: "superseded",
            updatedAt: movedAt,
          })
          .where(
            and(
              eq(mailPlacementOperation.mailboxId, run.mailboxId),
              eq(mailPlacementOperation.threadId, message.threadId),
              inArray(mailPlacementOperation.status, ["pending", "submitting"])
            )
          );
        message.mailboxState = mailboxState;
        changed = true;
      } else if (action.kind === "set-labels") {
        const { changedMessageIds } =
          await updateManagedMessageLabelAssignments({
            addLabelIds: action.addIds,
            database: tx,
            mailboxId: run.mailboxId,
            messageIds: [message.id],
            removeLabelIds: action.removeIds,
            ruleId: run.ruleId,
            source: "rule",
          });
        changed ||= changedMessageIds.size > 0;
      }
      results.push({ kind: action.kind, status: "applied" });
      if (action.kind === "stop-processing") {
        break;
      }
    }
    await tx
      .update(managedMailRuleRun)
      .set({
        actionResults: results,
        completedAt: forward === null ? new Date() : null,
        error: null,
        updatedAt: new Date(),
      })
      .where(eq(managedMailRuleRun.id, run.id));
    const committed = changed
      ? await appendManagedMailboxContentChange(tx, {
          changes: [
            {
              kind: "message.labels",
              messageId: message.id,
              threadId: message.threadId,
            },
          ],
          mailboxId: run.mailboxId,
        })
      : null;
    return { committed, forward };
  });
  await publishMailboxChange(result?.committed);
  return result?.forward ?? null;
};

export const applyManagedRulesToMessage = async (input: {
  mailboxId: string;
  messageId: string;
  ruleId?: string;
  snapshot?: ManagedRuleSnapshot;
  allowMatch?: boolean;
  now?: Date;
}) => {
  let rules: ManagedRuleSnapshot[];
  if (input.snapshot === undefined) {
    const records = await db
      .select()
      .from(managedMailRule)
      .where(
        and(
          eq(managedMailRule.mailboxId, input.mailboxId),
          eq(managedMailRule.enabled, true),
          input.ruleId ? eq(managedMailRule.id, input.ruleId) : undefined
        )
      )
      .orderBy(asc(managedMailRule.priority), asc(managedMailRule.name));
    rules = records.map(snapshotManagedRule);
  } else {
    rules = [input.snapshot];
  }
  let matched = false;
  let firstError: string | null = null;
  for (const rule of rules) {
    let run: typeof managedMailRuleRun.$inferSelect | undefined;
    try {
      const prepared = await prepareRuleRun({
        ...input,
        reapply: input.ruleId !== undefined,
        rule,
      });
      if (prepared === null) {
        continue;
      }
      if ("legacyMatched" in prepared) {
        matched ||= prepared.legacyMatched;
        if (prepared.legacyStop) {
          break;
        }
        continue;
      }
      run = prepared;
      if (!run.matched) {
        continue;
      }
      matched = true;
      while (true) {
        const forward = await advanceRuleRun(run);
        if (forward === null) {
          break;
        }
        if (forward.ownerUserId === null) {
          throw new ORPCError("CONFLICT", {
            message:
              "The rule owner is no longer available to send an automatic forward.",
          });
        }
        await sendManagedMailboxMessage({
          mailboxId: input.mailboxId,
          message: await createForwardMessage({
            action: forward.action,
            localId: `rule:${run.id}:${forward.actionResults.length}`,
            message: forward.message,
            ruleId: forward.ruleId,
          }),
          userId: forward.ownerUserId,
        });
        await db
          .update(managedMailRuleRun)
          .set({
            actionResults: [
              ...forward.actionResults,
              { kind: "forward", status: "applied" },
            ],
            error: null,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(managedMailRuleRun.id, run.id),
              eq(managedMailRuleRun.actionResults, forward.actionResults)
            )
          );
      }
      if (
        managedRuleSnapshotSchema
          .parse(run.definition)
          .actions.some((action) => action.kind === "stop-processing")
      ) {
        break;
      }
    } catch (error) {
      const message =
        error instanceof ORPCError && error.status < 500
          ? error.message
          : "Rule execution failed. Review any changes already applied before retrying.";
      reportMailFailure(
        error,
        run?.matched === true
          ? "managed-mail:apply-actions"
          : "managed-mail:apply-rules"
      );
      if (run !== undefined) {
        await db
          .update(managedMailRuleRun)
          .set({ error: message.slice(0, 2000), updatedAt: new Date() })
          .where(
            and(
              eq(managedMailRuleRun.id, run.id),
              isNull(managedMailRuleRun.completedAt)
            )
          );
      }
      firstError ??= message;
    }
  }
  return { error: firstError, matched };
};
