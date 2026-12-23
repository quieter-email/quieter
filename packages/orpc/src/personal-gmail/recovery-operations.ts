import type { DatabaseTransaction } from "@quieter/database/client";
import {
  mailCommandReceipt,
  mailPlacementOperation,
  personalGmailAdmission,
  personalGmailReconciliation,
} from "@quieter/database/schema";
import type { personalGmailOwnership } from "@quieter/database/schema";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import {
  abandonedCommand,
  abandonedPlacement,
  commandReceiptDigest,
  commandReceiptKey,
  commandReceiptOperationId,
  commandReceiptUpdatedAt,
  placementReceiptDigest,
  placementReceiptOperationId,
  placementReceiptUpdatedAt,
  retirableCommandReceipt,
  stalePlacementReceipt,
  uncertainCommandResult,
  unreviewedReceipt,
} from "./blockers";

type RecoveryStopReason =
  | "Action run changed or no longer needs fencing."
  | "Action run not found."
  | "Choose applied or not-applied for record-outcome."
  | "Confirm the recovery operation first."
  | "Every operation must still be pending for this mailbox and over one hour old. No operations were cleared."
  | "Expected the production coordinator."
  | "Fencing an Action run moves pending effects to review without recording an outcome. Leave outcome as unknown."
  | "Inspect the current version first."
  | "Invalid recovery operation."
  | "Leave outcome as unknown for retire-unknown."
  | "No connected mailbox."
  | "No matching enrollment."
  | "Pause the mailbox before fencing an interrupted Action run."
  | "Pause the mailbox before reconciliation."
  | "Pause the mailbox before reconciling an interrupted command."
  | "Pause the mailbox before reconciling an interrupted placement."
  | "Pause the mailbox before reconciling an interrupted submission."
  | "Pause the mailbox before retiring mail receipts."
  | "Receipt changed or no longer needs review."
  | "Receipt changed, is under one hour old, or no longer needs review."
  | "Supply 1 to 25 distinct operation UUIDs from inspect."
  | "Supply 1 to 25 distinct placement or command references from inspect."
  | "The enrolled mailbox owner or credential changed."
  | "The mailbox has not finished draining."
  | "The mailbox version or ownership changed."
  | "Wait for active mailbox operations to finish before retiring mail receipts.";

export const recoveryStopped = (reason: RecoveryStopReason) => {
  process.stderr.write(`Recovery stopped. ${reason}\n`);
  return new Error("Recovery stopped.");
};

const receiptMismatch = (requireStale: boolean) =>
  recoveryStopped(
    requireStale
      ? "Receipt changed, is under one hour old, or no longer needs review."
      : "Receipt changed or no longer needs review."
  );

export const validateRecoveryArguments = ({
  confirmed,
  epoch,
  operation,
  outcome,
  version,
}: {
  confirmed: string | undefined;
  epoch: number;
  operation: string | undefined;
  outcome: string | undefined;
  version: string | undefined;
}):
  | {
      operation:
        | "inspect"
        | "return"
        | "reconcile"
        | "fence-action"
        | "retire-unknown";
    }
  | { operation: "record-outcome"; decision: "applied" | "not-applied" }
  | { reason: RecoveryStopReason } => {
  if (operation === "inspect") {
    return { operation };
  }
  if (version !== String(epoch)) {
    return { reason: "Inspect the current version first." };
  }
  if (operation === "return") {
    return { operation };
  }
  if (confirmed !== "true") {
    return { reason: "Confirm the recovery operation first." };
  }
  if (operation === "record-outcome") {
    return outcome === "applied" || outcome === "not-applied"
      ? { decision: outcome, operation }
      : { reason: "Choose applied or not-applied for record-outcome." };
  }
  if (operation === "fence-action" || operation === "retire-unknown") {
    if (outcome !== undefined && outcome !== "" && outcome !== "unknown") {
      return {
        reason:
          operation === "fence-action"
            ? "Fencing an Action run moves pending effects to review without recording an outcome. Leave outcome as unknown."
            : "Leave outcome as unknown for retire-unknown.",
      };
    }
    return { operation };
  }
  return operation === "reconcile"
    ? { operation }
    : { reason: "Invalid recovery operation." };
};

export const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);

export const reviewablePlacement = sql`${mailPlacementOperation.status} = 'uncertain'
  or (${abandonedPlacement})`;

export const reviewableCommand = sql`(${uncertainCommandResult})
  or (${abandonedCommand})`;

export type ReceiptReference =
  | { kind: "action"; id: string; revision: number }
  | { kind: "compose"; id: string; revision: number }
  | { kind: "placement"; id: string; expectedDigest: string }
  | { kind: "command"; key: string; expectedDigest: string };

export type RetirableReceiptReference = Extract<
  ReceiptReference,
  { kind: "placement" | "command" }
>;

const receiptSchema = z.union([
  z.tuple([
    z.enum(["action", "compose"]),
    z.uuid(),
    z.string().regex(/^\d+$/u).pipe(z.coerce.number<string>().int().positive()),
  ]),
  z.tuple([z.literal("placement"), z.uuid(), digestSchema]),
  z.tuple([z.literal("command"), digestSchema, digestSchema]),
]);

export const parseReceiptReference = (
  raw: string | undefined
): ReceiptReference => {
  const [kind, identifier, revision] = receiptSchema.parse(raw?.split("/"));
  if (kind === "command") {
    return { expectedDigest: revision, key: identifier, kind };
  }
  if (kind === "placement") {
    return { expectedDigest: revision, id: identifier, kind };
  }
  return { id: identifier, kind, revision };
};

const receiptIdentity = (reference: RetirableReceiptReference) =>
  reference.kind === "command"
    ? `command:${reference.key}`
    : `placement:${reference.id.toLowerCase()}`;

export const parseRetirableReceiptBatch = (
  raw: string | undefined
): RetirableReceiptReference[] => {
  const entries = z.array(z.string()).min(1).max(25).parse(raw?.split(","));
  const seen = new Set<string>();
  const references = entries.map((entry) => {
    const reference = parseReceiptReference(entry.trim());
    if (reference.kind !== "command" && reference.kind !== "placement") {
      throw new Error("Only command and placement receipts can be retired.");
    }
    const identity = receiptIdentity(reference);
    if (seen.has(identity)) {
      throw new Error("Each receipt must appear only once.");
    }
    seen.add(identity);
    return reference;
  });
  return references.toSorted((a, b) =>
    receiptIdentity(a).localeCompare(receiptIdentity(b))
  );
};

type RecoveryContext = {
  mailboxId: string;
  state: Pick<typeof personalGmailOwnership.$inferSelect, "owner" | "target">;
  workflowRunId: string;
};

type Reconciliation = RecoveryContext &
  (
    | { decision: "applied" | "not-applied"; requireStale: false }
    | { decision: "unknown"; requireStale: true }
  );

export const recordPlacementReconciliation = async (
  tx: DatabaseTransaction,
  { id, expectedDigest }: Extract<ReceiptReference, { kind: "placement" }>,
  { decision, mailboxId, requireStale, state, workflowRunId }: Reconciliation
) => {
  const [record] = await tx
    .select({
      id: mailPlacementOperation.id,
      status: mailPlacementOperation.status,
    })
    .from(mailPlacementOperation)
    .where(
      and(
        eq(mailPlacementOperation.id, id),
        eq(mailPlacementOperation.mailboxId, mailboxId),
        eq(placementReceiptDigest, expectedDigest),
        reviewablePlacement,
        requireStale ? stalePlacementReceipt : undefined,
        unreviewedReceipt("placement")
      )
    )
    .for("update");
  if (!record?.id) {
    throw receiptMismatch(requireStale);
  }
  if (
    (record.status !== "uncertain" || decision === "unknown") &&
    state.target === null &&
    state.owner !== "production"
  ) {
    throw recoveryStopped(
      "Pause the mailbox before reconciling an interrupted placement."
    );
  }
  const inserted = await tx.execute<{ operationId: string }>(sql`
    insert into ${personalGmailReconciliation} (
      "kind",
      "mailboxId",
      "operationId",
      "outcome",
      "receiptUpdatedAt",
      "workflowRunId"
    )
    select
      'placement',
      ${mailPlacementOperation.mailboxId},
      ${placementReceiptOperationId},
      ${decision},
      ${placementReceiptUpdatedAt},
      ${workflowRunId}
    from ${mailPlacementOperation}
    where ${mailPlacementOperation.id} = ${record.id}
      and ${mailPlacementOperation.mailboxId} = ${mailboxId}
      and ${placementReceiptDigest} = ${expectedDigest}
    returning "operationId"
  `);
  if (inserted.length !== 1) {
    throw receiptMismatch(requireStale);
  }
};

export const recordCommandReconciliation = async (
  tx: DatabaseTransaction,
  { key, expectedDigest }: Extract<ReceiptReference, { kind: "command" }>,
  { decision, mailboxId, requireStale, state, workflowRunId }: Reconciliation
) => {
  const records = await tx
    .select({
      actorUserId: mailCommandReceipt.actorUserId,
      requestId: mailCommandReceipt.requestId,
      result: mailCommandReceipt.result,
    })
    .from(mailCommandReceipt)
    .where(
      and(
        eq(mailCommandReceipt.mailboxId, mailboxId),
        eq(commandReceiptKey, key),
        eq(commandReceiptDigest, expectedDigest),
        reviewableCommand,
        requireStale ? retirableCommandReceipt : undefined,
        unreviewedReceipt("command")
      )
    )
    .for("update");
  const [record] = records;
  if (records.length !== 1 || record === undefined) {
    throw receiptMismatch(requireStale);
  }
  if (
    (record.result === null || decision === "unknown") &&
    state.target === null &&
    state.owner !== "production"
  ) {
    throw recoveryStopped(
      "Pause the mailbox before reconciling an interrupted command."
    );
  }
  const inserted = await tx.execute<{ operationId: string }>(sql`
    insert into ${personalGmailReconciliation} (
      "kind",
      "mailboxId",
      "operationId",
      "outcome",
      "receiptUpdatedAt",
      "workflowRunId"
    )
    select
      'command',
      ${mailCommandReceipt.mailboxId},
      ${commandReceiptOperationId},
      ${decision},
      ${commandReceiptUpdatedAt},
      ${workflowRunId}
    from ${mailCommandReceipt}
    where ${mailCommandReceipt.actorUserId} = ${record.actorUserId}
      and ${mailCommandReceipt.mailboxId} = ${mailboxId}
      and ${mailCommandReceipt.requestId} = ${record.requestId}
      and ${commandReceiptDigest} = ${expectedDigest}
    returning "operationId"
  `);
  if (inserted.length !== 1) {
    throw receiptMismatch(requireStale);
  }
};

export const retireUnknownReceipts = async (
  tx: DatabaseTransaction,
  references: readonly RetirableReceiptReference[],
  context: RecoveryContext
) => {
  if (context.state.target === null && context.state.owner !== "production") {
    throw recoveryStopped("Pause the mailbox before retiring mail receipts.");
  }
  const [active] = await tx
    .select({ id: personalGmailAdmission.id })
    .from(personalGmailAdmission)
    .where(eq(personalGmailAdmission.mailboxId, context.mailboxId))
    .limit(1);
  if (active !== undefined) {
    throw recoveryStopped(
      "Wait for active mailbox operations to finish before retiring mail receipts."
    );
  }
  const options = {
    ...context,
    decision: "unknown",
    requireStale: true,
  } as const;
  for (const reference of references) {
    if (reference.kind === "placement") {
      await recordPlacementReconciliation(tx, reference, options);
    } else {
      await recordCommandReconciliation(tx, reference, options);
    }
  }
};
