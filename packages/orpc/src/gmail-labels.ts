import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import { gmailLabel } from "@quieter/database/schema";
import type { AutoLabelSettings } from "@quieter/mail/auto-label";
import { mailboxLabelColorSchema } from "@quieter/mail/mailbox-organization";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import type { MailLabelListItem } from "@quieter/mail/messages";
import { and, eq, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  lockMailboxLabelOrganization,
  pruneMailboxLabelOrganization,
} from "./mail/label-organization-repository";

export type GmailLabelWithDetails = MailLabelListItem & {
  autoLabel: AutoLabelSettings | null;
  color: MailboxLabelColor;
  description: string | null;
  inclusionCriteria: string | null;
};

const withGmailLabelCatalog = async <T>(
  mailboxId: string,
  signal: AbortSignal | undefined,
  run: (transaction: DatabaseTransaction, signal: AbortSignal) => Promise<T>
) => {
  const deadline = AbortSignal.timeout(15_000);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  return await db.transaction(async (tx) => {
    // Fetch under the same lock as label mutations so an older snapshot cannot undo them.
    await lockMailboxLabelOrganization(tx, mailboxId);
    requestSignal.throwIfAborted();
    return await run(tx, requestSignal);
  });
};

export const syncGmailLabels = async (
  mailboxId: string,
  loadLabels: (signal: AbortSignal) => Promise<MailLabelListItem[]>,
  signal?: AbortSignal
): Promise<GmailLabelWithDetails[]> => {
  const catalog = await withGmailLabelCatalog(
    mailboxId,
    signal,
    async (transaction, requestSignal) => {
      const labels = await loadLabels(requestSignal);
      const userLabels = labels.filter((label) => label.type === "user");
      const labelIds = userLabels.map(({ id }) => id);
      const liveLabelIds = new Set(labelIds);
      const mailboxScope = eq(gmailLabel.mailboxId, mailboxId);
      const now = new Date();

      if (userLabels.length > 0) {
        await transaction
          .insert(gmailLabel)
          .values(
            userLabels.map((label) => ({
              color: "gray",
              createdAt: now,
              labelId: label.id,
              mailboxId,
              name: label.name,
              updatedAt: now,
            }))
          )
          .onConflictDoUpdate({
            set: {
              name: alias(gmailLabel, "excluded").name,
              updatedAt: now,
            },
            target: [gmailLabel.mailboxId, gmailLabel.labelId],
          });
      }

      await transaction
        .delete(gmailLabel)
        .where(
          and(
            mailboxScope,
            labelIds.length > 0
              ? notInArray(gmailLabel.labelId, labelIds)
              : undefined
          )
        );
      await pruneMailboxLabelOrganization(transaction, mailboxId, (id) =>
        liveLabelIds.has(id)
      );

      const details = await transaction
        .select({
          autoLabel: gmailLabel.autoLabel,
          color: gmailLabel.color,
          description: gmailLabel.description,
          inclusionCriteria: gmailLabel.inclusionCriteria,
          labelId: gmailLabel.labelId,
        })
        .from(gmailLabel)
        .where(mailboxScope);
      return { details, labels };
    }
  );
  const detailsByLabelId = new Map(
    catalog.details.map((detail) => [detail.labelId, detail])
  );

  return catalog.labels.map((label) => ({
    ...label,
    autoLabel: detailsByLabelId.get(label.id)?.autoLabel ?? null,
    color: mailboxLabelColorSchema.parse(
      detailsByLabelId.get(label.id)?.color ?? "gray"
    ),
    description: detailsByLabelId.get(label.id)?.description ?? null,
    inclusionCriteria:
      detailsByLabelId.get(label.id)?.inclusionCriteria ?? null,
  }));
};

export const saveGmailLabelDetails = async (input: {
  autoLabel?: AutoLabelSettings | null;
  description: string | null;
  inclusionCriteria: string | null;
  labelId: string;
  mailboxId: string;
}) => {
  const [updatedLabel] = await db
    .update(gmailLabel)
    .set({
      ...(input.autoLabel === undefined ? {} : { autoLabel: input.autoLabel }),
      description: input.description,
      inclusionCriteria: input.inclusionCriteria,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(gmailLabel.mailboxId, input.mailboxId),
        eq(gmailLabel.labelId, input.labelId)
      )
    )
    .returning({
      autoLabel: gmailLabel.autoLabel,
      description: gmailLabel.description,
      inclusionCriteria: gmailLabel.inclusionCriteria,
      labelId: gmailLabel.labelId,
    });

  return updatedLabel;
};

export const upsertSyncedGmailLabel = async (
  mailboxId: string,
  mutateLabel: (signal: AbortSignal) => Promise<MailLabelListItem>,
  {
    autoLabel,
    color,
    description,
  }: {
    autoLabel?: AutoLabelSettings | null;
    color?: MailboxLabelColor;
    description?: string | null;
  },
  signal?: AbortSignal
): Promise<GmailLabelWithDetails> => {
  const updatedLabel = await withGmailLabelCatalog(
    mailboxId,
    signal,
    async (tx, requestSignal) => {
      const label = await mutateLabel(requestSignal);
      const now = new Date();
      const [record] = await tx
        .insert(gmailLabel)
        .values({
          autoLabel,
          color: color ?? "gray",
          createdAt: now,
          description,
          labelId: label.id,
          mailboxId,
          name: label.name,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          set: {
            ...(color ? { color } : {}),
            ...(autoLabel === undefined ? {} : { autoLabel }),
            ...(description === undefined ? {} : { description }),
            name: label.name,
            updatedAt: now,
          },
          target: [gmailLabel.mailboxId, gmailLabel.labelId],
        })
        .returning({
          autoLabel: gmailLabel.autoLabel,
          color: gmailLabel.color,
          description: gmailLabel.description,
          inclusionCriteria: gmailLabel.inclusionCriteria,
        });
      return { label, record };
    }
  );

  const { label, record } = updatedLabel;
  return {
    ...label,
    autoLabel: record?.autoLabel ?? null,
    color: mailboxLabelColorSchema.parse(record?.color ?? "gray"),
    description: record?.description ?? null,
    inclusionCriteria: record?.inclusionCriteria ?? null,
  };
};

export const deleteSyncedGmailLabel = async (
  mailboxId: string,
  deleteLabel: (signal: AbortSignal) => Promise<{ id: string }>,
  signal?: AbortSignal
) =>
  await withGmailLabelCatalog(mailboxId, signal, async (tx, requestSignal) => {
    const result = await deleteLabel(requestSignal);
    await tx
      .delete(gmailLabel)
      .where(
        and(
          eq(gmailLabel.mailboxId, mailboxId),
          eq(gmailLabel.labelId, result.id)
        )
      );
    await pruneMailboxLabelOrganization(
      tx,
      mailboxId,
      (id) => id !== result.id
    );
    return result;
  });
