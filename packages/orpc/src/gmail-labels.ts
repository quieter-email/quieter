import { randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import type {
  DatabaseExecutor,
  DatabaseTransaction,
} from "@quieter/database/client";
import { gmailLabel, mailboxLabelOrganization } from "@quieter/database/schema";
import { isGmailServiceError } from "@quieter/gmail";
import type { AutoLabelSettings } from "@quieter/mail/auto-label";
import {
  emptyLabelOrganization,
  mailboxLabelColorSchema,
} from "@quieter/mail/mailbox-organization";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import type { MailLabelListItem } from "@quieter/mail/messages";
import { reportError } from "@quieter/observability";
import { and, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  lockMailboxLabelOrganization,
  pruneMailboxLabelOrganization,
} from "./mail/label-organization-repository";
import { updateManagedLabelReferences } from "./managed-mail/labels/references";

export type GmailLabelWithDetails = MailLabelListItem & {
  autoLabel: AutoLabelSettings | null;
  color: MailboxLabelColor;
  description: string | null;
  inclusionCriteria: string | null;
};

export const gmailAutoLabelRules = (
  labels: Omit<GmailLabelWithDetails, "color">[]
) =>
  labels
    .filter(
      (label) => label.type === "user" && label.autoLabel?.enabled !== false
    )
    .map(({ autoLabel, description, id, inclusionCriteria, name }) => ({
      autoLabel,
      description,
      id,
      inclusionCriteria,
      name,
    }));

type GmailLabelSettings = {
  autoLabel?: AutoLabelSettings | null;
  color?: MailboxLabelColor;
  description?: string | null;
};

type LoadLabels = (signal: AbortSignal) => Promise<MailLabelListItem[]>;

const labelDetails = {
  autoLabel: gmailLabel.autoLabel,
  color: gmailLabel.color,
  description: gmailLabel.description,
  inclusionCriteria: gmailLabel.inclusionCriteria,
  labelId: gmailLabel.labelId,
};

const labelRequestSignal = (signal?: AbortSignal) => {
  const deadline = AbortSignal.timeout(15_000);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
};

const readCatalogRevision = async (
  database: DatabaseExecutor,
  mailboxId: string
) => {
  const [record] = await database
    .select({ revision: mailboxLabelOrganization.gmailCatalogRevision })
    .from(mailboxLabelOrganization)
    .where(eq(mailboxLabelOrganization.mailboxId, mailboxId));
  return record?.revision ?? null;
};

const commitCatalog = async <T>(
  mailboxId: string,
  expectedRevision: string | null | undefined,
  write: (transaction: DatabaseTransaction) => Promise<{
    changed: boolean;
    value: T;
  }>
) =>
  await db.transaction(async (tx) => {
    await lockMailboxLabelOrganization(tx, mailboxId);
    if (
      expectedRevision !== undefined &&
      (await readCatalogRevision(tx, mailboxId)) !== expectedRevision
    ) {
      return null;
    }
    const { changed, value } = await write(tx);
    if (!changed) {
      return value;
    }
    const gmailCatalogRevision = randomUUID();
    await tx
      .insert(mailboxLabelOrganization)
      .values({
        gmailCatalogRevision,
        mailboxId,
        organization: emptyLabelOrganization,
      })
      .onConflictDoUpdate({
        set: { gmailCatalogRevision },
        target: mailboxLabelOrganization.mailboxId,
      });
    return value;
  });

const upsertGmailRecord = async (
  tx: DatabaseTransaction,
  mailboxId: string,
  label: MailLabelListItem,
  { autoLabel, color, description }: GmailLabelSettings
) => {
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
    .returning(labelDetails);
  return record;
};

const enrichLabel = (
  label: MailLabelListItem,
  details: Awaited<ReturnType<typeof upsertGmailRecord>> | undefined
): GmailLabelWithDetails => ({
  ...label,
  autoLabel: details?.autoLabel ?? null,
  color: mailboxLabelColorSchema.parse(details?.color ?? "gray"),
  description: details?.description ?? null,
  inclusionCriteria: details?.inclusionCriteria ?? null,
});

const reconcileGmailLabels = async (
  mailboxId: string,
  loadLabels: LoadLabels,
  signal: AbortSignal,
  change?: { label: MailLabelListItem; settings: GmailLabelSettings }
): Promise<GmailLabelWithDetails[]> => {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const revision = await readCatalogRevision(db, mailboxId);
    signal.throwIfAborted();
    const labels = await loadLabels(signal);
    const userLabels = labels.filter((label) => label.type === "user");
    const liveLabelIds = new Set(userLabels.map(({ id }) => id));
    const mailboxScope = eq(gmailLabel.mailboxId, mailboxId);
    const details = await commitCatalog(
      mailboxId,
      revision,
      async (transaction) => {
        signal.throwIfAborted();
        const existing = await transaction
          .select({ ...labelDetails, name: gmailLabel.name })
          .from(gmailLabel)
          .where(mailboxScope);
        const existingNames = new Map(
          existing.map(({ labelId, name }) => [labelId, name])
        );
        const newOrRenamed = userLabels.filter(
          ({ id, name }) => existingNames.get(id) !== name
        );
        const removedIds = existing
          .filter(({ labelId }) => !liveLabelIds.has(labelId))
          .map(({ labelId }) => labelId);
        if (newOrRenamed.length > 0) {
          const now = new Date();
          await transaction
            .insert(gmailLabel)
            .values(
              newOrRenamed.map((label) => ({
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

        if (removedIds.length > 0) {
          for (const id of removedIds) {
            await updateManagedLabelReferences(
              transaction,
              { id, mailboxId },
              true
            );
          }
          await transaction
            .delete(gmailLabel)
            .where(and(mailboxScope, inArray(gmailLabel.labelId, removedIds)));
        }
        const layoutChanged = await pruneMailboxLabelOrganization(
          transaction,
          mailboxId,
          (id) => liveLabelIds.has(id)
        );
        const applySettings =
          change !== undefined &&
          userLabels.some(
            ({ id, name }) =>
              id === change.label.id && name === change.label.name
          );
        if (applySettings) {
          await upsertGmailRecord(
            transaction,
            mailboxId,
            change.label,
            change.settings
          );
        }
        const labelsChanged =
          newOrRenamed.length > 0 || removedIds.length > 0 || applySettings;
        return {
          changed: labelsChanged || layoutChanged,
          value: labelsChanged
            ? await transaction
                .select(labelDetails)
                .from(gmailLabel)
                .where(mailboxScope)
            : existing,
        };
      }
    );
    if (details !== null) {
      const detailsByLabelId = new Map(
        details.map((record) => [record.labelId, record])
      );
      return labels.map((label) =>
        enrichLabel(label, detailsByLabelId.get(label.id))
      );
    }
  }
  throw new ORPCError("CONFLICT", {
    message: "Labels changed while they were loading. Refresh and try again.",
  });
};

export const syncGmailLabels = async (
  mailboxId: string,
  loadLabels: LoadLabels,
  signal?: AbortSignal
) =>
  await reconcileGmailLabels(mailboxId, loadLabels, labelRequestSignal(signal));

const finishGmailLabelChange = async <T>(
  signal: AbortSignal,
  save: () => Promise<T>
) => {
  try {
    return await save();
  } catch (error) {
    if (
      !signal.aborted &&
      !(error instanceof ORPCError && error.status < 500) &&
      !(isGmailServiceError(error) && error.status >= 400 && error.status < 500)
    ) {
      reportError(error, { operation: "gmail:reconcile-label-catalog" });
    }
    // A provider error here must not cause the authorization handler to replay the write.
    throw new ORPCError("CONFLICT", {
      message:
        "Your email account saved the change, but label settings couldn't be refreshed. Refresh your labels before trying again.",
    });
  }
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
  { loadLabels, ...settings }: GmailLabelSettings & { loadLabels: LoadLabels },
  signal?: AbortSignal
): Promise<GmailLabelWithDetails> => {
  const requestSignal = labelRequestSignal(signal);
  const revision = await readCatalogRevision(db, mailboxId);
  requestSignal.throwIfAborted();
  const label = await mutateLabel(requestSignal);
  return await finishGmailLabelChange(requestSignal, async () => {
    const record = await commitCatalog(mailboxId, revision, async (tx) => ({
      changed: true,
      value: await upsertGmailRecord(tx, mailboxId, label, settings),
    }));
    if (record !== null) {
      return enrichLabel(label, record);
    }

    const labels = await reconcileGmailLabels(
      mailboxId,
      loadLabels,
      requestSignal,
      { label, settings }
    );
    const currentLabel = labels.find(
      ({ id, name }) => id === label.id && name === label.name
    );
    if (currentLabel === undefined) {
      throw new ORPCError("CONFLICT");
    }
    return currentLabel;
  });
};

export const deleteSyncedGmailLabel = async (
  mailboxId: string,
  deleteLabel: (signal: AbortSignal) => Promise<{ id: string }>,
  signal?: AbortSignal
) => {
  const requestSignal = labelRequestSignal(signal);
  requestSignal.throwIfAborted();
  const result = await deleteLabel(requestSignal);
  await finishGmailLabelChange(requestSignal, async () => {
    await commitCatalog(mailboxId, undefined, async (tx) => {
      await updateManagedLabelReferences(
        tx,
        { id: result.id, mailboxId },
        true
      );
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
      return { changed: true, value: undefined };
    });
  });
  return result;
};
