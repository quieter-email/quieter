import { db } from "@quieter/database/client";
import type { DatabaseTransaction } from "@quieter/database/client";
import {
  gmailComposeOperation,
  gmailCredential,
  mailbox,
  mailboxAgentEffect,
  mailboxAgentRun,
  mailCommandReceipt,
  mailPlacementOperation,
  personalGmailAdmission as admission,
  personalGmailOwnership as ownership,
  personalGmailReconciliation,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";

import {
  abandonedCommand,
  abandonedPlacement,
  abandonedSubmission,
  commandReceiptDigest,
  commandReceiptKey,
  commandReceiptOperationId,
  commandReceiptUpdatedAt,
  expiredActionRun,
  placementReceiptDigest,
  placementReceiptOperationId,
  placementReceiptUpdatedAt,
  uncertainCommandResult,
  unreviewedReceipt,
} from "./blockers";
import {
  getPersonalGmailRecoveryStatus,
  recoverPersonalGmailToProduction,
} from "./ownership";

// These are operator instructions only. Never print an upstream exception.
const recoveryStopped = (reason: string) => {
  process.stderr.write(`Recovery stopped. ${reason}\n`);
  return new Error("Recovery stopped.");
};

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/u);

const reviewableReceipt = (kind: "action" | "compose") =>
  kind === "action"
    ? eq(mailboxAgentEffect.status, "uncertain")
    : sql`${gmailComposeOperation.operationKey} not like 'lock:%' and (
        ${gmailComposeOperation.status} = 'unknown'
        or (${abandonedSubmission})
      )`;

const reviewablePlacement = sql`${mailPlacementOperation.status} = 'uncertain'
  or (${abandonedPlacement})`;

const reviewableCommand = sql`(${uncertainCommandResult})
  or (${abandonedCommand})`;

const hasPendingEffects = sql`exists (
  select 1 from ${mailboxAgentEffect}
  where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id}
    and ${mailboxAgentEffect.mailboxId} = ${mailboxAgentRun.mailboxId}
    and ${mailboxAgentEffect.status} = 'pending'
)`;

const fenceableActionRun = sql`(${expiredActionRun})
  or (${mailboxAgentRun.status} <> 'running' and ${hasPendingEffects})`;

const actionRunRevision = sql<string>`encode(
  sha256(
    convert_to(
      jsonb_build_object(
        'attempts', ${mailboxAgentRun.attempts},
        'effects', coalesce(
          (
            select jsonb_agg(
              jsonb_build_object(
                'id', ${mailboxAgentEffect.id},
                'status', ${mailboxAgentEffect.status},
                'updatedAt', to_char(${mailboxAgentEffect.updatedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
              )
              order by ${mailboxAgentEffect.id}
            )
            from ${mailboxAgentEffect}
            where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id}
              and ${mailboxAgentEffect.mailboxId} = ${mailboxAgentRun.mailboxId}
          ),
          '[]'::jsonb
        ),
        'finishedAt', to_char(${mailboxAgentRun.finishedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'id', ${mailboxAgentRun.id},
        'leaseExpiresAt', to_char(${mailboxAgentRun.leaseExpiresAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'leaseToken', ${mailboxAgentRun.leaseToken},
        'mailboxId', ${mailboxAgentRun.mailboxId},
        'status', ${mailboxAgentRun.status},
        'updatedAt', to_char(${mailboxAgentRun.updatedAt}, 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
      )::text,
      'UTF8'
    )
  ),
  'hex'
)`;

const pendingEffectCount = sql<number>`(
  select count(*)::integer
  from ${mailboxAgentEffect}
  where ${mailboxAgentEffect.runId} = ${mailboxAgentRun.id}
    and ${mailboxAgentEffect.mailboxId} = ${mailboxAgentRun.mailboxId}
    and ${mailboxAgentEffect.status} = 'pending'
)`;

const [operation, version, interrupted, confirmed, outcome] =
  process.argv.slice(2);
const subject = requireServerEnv("QUIETER_PERSONAL_GMAIL_SUBJECT");
if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
  throw recoveryStopped("Expected the production coordinator.");
}
const [account] = await db
  .select({
    mailboxId: ownership.mailboxId,
    userId: mailbox.ownerUserId,
  })
  .from(ownership)
  .innerJoin(mailbox, eq(ownership.mailboxId, mailbox.id))
  .innerJoin(
    gmailCredential,
    and(
      eq(gmailCredential.mailboxId, ownership.mailboxId),
      eq(gmailCredential.googleSubject, subject)
    )
  )
  .where(
    and(eq(ownership.googleSubject, subject), eq(mailbox.provider, "gmail"))
  );
if (!account?.userId) {
  throw recoveryStopped("No matching enrollment.");
}
const owner = { mailboxId: account.mailboxId, userId: account.userId };
const status = await getPersonalGmailRecoveryStatus(owner);
if (!status) {
  throw recoveryStopped("No connected mailbox.");
}
const scope = eq(admission.mailboxId, owner.mailboxId);

// Follow the ownership lock order (mailbox + credential -> ownership) and
// re-check owner, subject, epoch, and ownership state inside the transaction.
const lockRecoveryOwnership = async (tx: DatabaseTransaction) => {
  const [lockedAccount] = await tx
    .select({ id: gmailCredential.mailboxId })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .where(
      and(
        eq(mailbox.id, owner.mailboxId),
        eq(mailbox.ownerUserId, owner.userId),
        eq(mailbox.provider, "gmail"),
        eq(gmailCredential.googleSubject, subject)
      )
    )
    .for("update");
  if (lockedAccount === undefined) {
    throw recoveryStopped("The enrolled mailbox owner or credential changed.");
  }
  const [state] = await tx
    .select()
    .from(ownership)
    .where(
      and(
        eq(ownership.mailboxId, owner.mailboxId),
        eq(ownership.googleSubject, subject)
      )
    )
    .for("update");
  if (
    state?.epoch !== status.epoch ||
    state.owner !== status.owner ||
    state.target !== status.target
  ) {
    throw recoveryStopped("The mailbox version or ownership changed.");
  }
  return state;
};

process.stdout.write(
  `Owner ${status.owner}, version ${status.epoch}, target ${status.target ?? "none"}.\n`
);
if (operation === "inspect") {
  const pending = await db
    .select({
      id: admission.id,
      source: admission.source,
      startedAt: admission.startedAt,
    })
    .from(admission)
    .where(scope);
  for (const row of pending) {
    process.stdout.write(
      `${row.id} ${row.source} ${row.startedAt.toISOString()}\n`
    );
  }
  const runs = await db
    .select({
      id: mailboxAgentRun.id,
      pendingEffects: pendingEffectCount,
      revision: actionRunRevision,
      status: mailboxAgentRun.status,
    })
    .from(mailboxAgentRun)
    .where(
      and(eq(mailboxAgentRun.mailboxId, owner.mailboxId), fenceableActionRun)
    )
    .orderBy(asc(mailboxAgentRun.createdAt), asc(mailboxAgentRun.id));
  for (const row of runs) {
    process.stdout.write(
      `Fence action-run/${row.id}/${row.revision} (${row.status}, ${row.pendingEffects} pending)\n`
    );
  }
  for (const kind of ["action", "compose"] as const) {
    const table =
      kind === "action" ? mailboxAgentEffect : gmailComposeOperation;
    const rows = await db
      .select({
        id: table.id,
        status: table.status,
        updatedAt: table.updatedAt,
      })
      .from(table)
      .where(
        and(
          eq(table.mailboxId, owner.mailboxId),
          reviewableReceipt(kind),
          unreviewedReceipt(kind)
        )
      );
    for (const row of rows) {
      process.stdout.write(
        `Review ${kind}/${row.id}/${row.updatedAt.getTime()} (${row.status})\n`
      );
    }
  }
  const placements = await db
    .select({
      id: mailPlacementOperation.id,
      revision: placementReceiptDigest,
      status: mailPlacementOperation.status,
    })
    .from(mailPlacementOperation)
    .where(
      and(
        eq(mailPlacementOperation.mailboxId, owner.mailboxId),
        reviewablePlacement,
        unreviewedReceipt("placement")
      )
    )
    .orderBy(asc(mailPlacementOperation.sequence));
  for (const row of placements) {
    process.stdout.write(
      `Review placement/${row.id}/${row.revision} (${row.status})\n`
    );
  }
  const commands = await db
    .select({
      executionState: mailCommandReceipt.executionState,
      key: commandReceiptKey,
      result: mailCommandReceipt.result,
      revision: commandReceiptDigest,
    })
    .from(mailCommandReceipt)
    .where(
      and(
        eq(mailCommandReceipt.mailboxId, owner.mailboxId),
        reviewableCommand,
        unreviewedReceipt("command")
      )
    )
    .orderBy(
      asc(mailCommandReceipt.createdAt),
      asc(mailCommandReceipt.requestId)
    );
  for (const row of commands) {
    const label =
      row.result?.receipt?.status ?? row.executionState?.phase ?? "in-flight";
    process.stdout.write(
      `Review command/${row.key}/${row.revision} (${label})\n`
    );
  }
  for (const blocker of status.blockers) {
    process.stdout.write(`${blocker}\n`);
  }
} else if (version !== String(status.epoch)) {
  throw recoveryStopped("Inspect the current version first.");
} else if (operation === "return") {
  const result = await recoverPersonalGmailToProduction({
    ...owner,
    expectedEpoch: status.epoch,
    requestId: crypto.randomUUID(),
  });
  if (result?.phase === "active" && result.owner === "production") {
    process.stdout.write(`Production active at version ${result.epoch}.\n`);
  } else if (status.target === null && result?.target === "production") {
    process.stdout.write(
      `Mailbox paused for recovery at version ${result.epoch}. Inspect and reconcile remaining blockers before running return again.\n`
    );
  } else {
    throw recoveryStopped("The mailbox has not finished draining.");
  }
} else if (operation === "fence-action" && confirmed === "true") {
  if (outcome !== undefined && outcome !== "" && outcome !== "unknown") {
    throw recoveryStopped(
      "Fencing an Action run moves pending effects to review without recording an outcome. Leave outcome as unknown."
    );
  }
  const [, runId, expectedRevision] = z
    .tuple([z.literal("action-run"), z.uuid(), digestSchema])
    .parse(interrupted?.split("/"));
  const movedCount = await db.transaction(async (tx) => {
    const state = await lockRecoveryOwnership(tx);
    if (state.target === null && state.owner !== "production") {
      throw recoveryStopped(
        "Pause the mailbox before fencing an interrupted Action run."
      );
    }
    const [lockedRun] = await tx
      .select({
        finishedAt: mailboxAgentRun.finishedAt,
        id: mailboxAgentRun.id,
        leaseExpiresAt: mailboxAgentRun.leaseExpiresAt,
        leaseToken: mailboxAgentRun.leaseToken,
        status: mailboxAgentRun.status,
      })
      .from(mailboxAgentRun)
      .where(
        and(
          eq(mailboxAgentRun.id, runId),
          eq(mailboxAgentRun.mailboxId, owner.mailboxId)
        )
      )
      .for("update");
    if (lockedRun === undefined) {
      throw recoveryStopped("Action run not found.");
    }
    const effects = await tx
      .select({ id: mailboxAgentEffect.id })
      .from(mailboxAgentEffect)
      .where(
        and(
          eq(mailboxAgentEffect.runId, runId),
          eq(mailboxAgentEffect.mailboxId, owner.mailboxId)
        )
      )
      .orderBy(asc(mailboxAgentEffect.id))
      .for("update");
    const [verified] = await tx
      .select({
        id: mailboxAgentRun.id,
        revision: actionRunRevision,
      })
      .from(mailboxAgentRun)
      .where(
        and(
          eq(mailboxAgentRun.id, runId),
          eq(mailboxAgentRun.mailboxId, owner.mailboxId),
          fenceableActionRun
        )
      );
    if (verified?.revision !== expectedRevision) {
      throw recoveryStopped("Action run changed or no longer needs fencing.");
    }
    const now = new Date();
    const moved = await tx
      .update(mailboxAgentEffect)
      .set({ status: "uncertain", updatedAt: now })
      .where(
        and(
          eq(mailboxAgentEffect.runId, runId),
          eq(mailboxAgentEffect.mailboxId, owner.mailboxId),
          eq(mailboxAgentEffect.status, "pending")
        )
      )
      .returning({ id: mailboxAgentEffect.id });
    if (lockedRun.status === "running") {
      await tx
        .update(mailboxAgentRun)
        .set({
          errorMessage:
            effects.length > 0
              ? "An earlier attempt may have changed your mail or a connected account. Review the existing result before taking further action."
              : "This action could not finish. Run it again manually when you are ready.",
          finishedAt: lockedRun.finishedAt ?? now,
          leaseExpiresAt: null,
          leaseToken: null,
          status: "needs_attention",
          updatedAt: now,
        })
        .where(
          and(
            eq(mailboxAgentRun.id, runId),
            eq(mailboxAgentRun.mailboxId, owner.mailboxId),
            eq(mailboxAgentRun.status, "running")
          )
        );
    } else if (
      lockedRun.leaseToken !== null ||
      lockedRun.leaseExpiresAt !== null
    ) {
      await tx
        .update(mailboxAgentRun)
        .set({
          leaseExpiresAt: null,
          leaseToken: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(mailboxAgentRun.id, runId),
            eq(mailboxAgentRun.mailboxId, owner.mailboxId)
          )
        );
    }
    return moved.length;
  });
  process.stdout.write(
    `Fenced Action run ${runId} and moved ${movedCount} pending effect(s) to uncertain review. Inspect again and verify any uncertain effects before returning to production.\n`
  );
} else if (operation === "record-outcome" && confirmed === "true") {
  const parts = interrupted?.split("/") ?? [];
  const kind = z
    .enum(["action", "command", "compose", "placement"])
    .parse(parts[0]);
  const decision = z.enum(["applied", "not-applied"]).parse(outcome);
  const workflowRunId = z.string().regex(/^\d+$/u).parse(process.argv[7]);
  await db.transaction(async (tx) => {
    const state = await lockRecoveryOwnership(tx);
    if (kind === "action" || kind === "compose") {
      const [, id, revision] = z
        .tuple([
          z.enum(["action", "compose"]),
          z.uuid(),
          z.coerce.number().int().positive(),
        ])
        .parse(parts);
      const table =
        kind === "action" ? mailboxAgentEffect : gmailComposeOperation;
      const [record] = await tx
        .select({
          id: table.id,
          status: table.status,
          updatedAt: table.updatedAt,
        })
        .from(table)
        .where(
          and(
            eq(table.id, id),
            eq(table.mailboxId, owner.mailboxId),
            eq(table.updatedAt, new Date(revision)),
            reviewableReceipt(kind),
            unreviewedReceipt(kind)
          )
        )
        .for("update");
      if (!record?.id) {
        throw recoveryStopped("Receipt changed or no longer needs review.");
      }
      if (
        record.status === "submitting" &&
        state.target === null &&
        state.owner !== "production"
      ) {
        throw recoveryStopped(
          "Pause the mailbox before reconciling an interrupted submission."
        );
      }
      await tx.insert(personalGmailReconciliation).values({
        kind,
        mailboxId: owner.mailboxId,
        operationId: id,
        outcome: decision,
        receiptUpdatedAt: record.updatedAt,
        workflowRunId,
      });
    } else if (kind === "placement") {
      const [, id, expectedDigest] = z
        .tuple([z.literal("placement"), z.uuid(), digestSchema])
        .parse(parts);
      const [record] = await tx
        .select({
          id: mailPlacementOperation.id,
          status: mailPlacementOperation.status,
        })
        .from(mailPlacementOperation)
        .where(
          and(
            eq(mailPlacementOperation.id, id),
            eq(mailPlacementOperation.mailboxId, owner.mailboxId),
            eq(placementReceiptDigest, expectedDigest),
            reviewablePlacement,
            unreviewedReceipt("placement")
          )
        )
        .for("update");
      if (!record?.id) {
        throw recoveryStopped("Receipt changed or no longer needs review.");
      }
      if (
        record.status !== "uncertain" &&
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
          and ${mailPlacementOperation.mailboxId} = ${owner.mailboxId}
          and ${placementReceiptDigest} = ${expectedDigest}
        returning "operationId"
      `);
      if (inserted.length !== 1) {
        throw recoveryStopped("Receipt changed or no longer needs review.");
      }
    } else {
      const [, key, expectedDigest] = z
        .tuple([z.literal("command"), digestSchema, digestSchema])
        .parse(parts);
      const records = await tx
        .select({
          actorUserId: mailCommandReceipt.actorUserId,
          requestId: mailCommandReceipt.requestId,
          result: mailCommandReceipt.result,
        })
        .from(mailCommandReceipt)
        .where(
          and(
            eq(mailCommandReceipt.mailboxId, owner.mailboxId),
            eq(commandReceiptKey, key),
            eq(commandReceiptDigest, expectedDigest),
            reviewableCommand,
            unreviewedReceipt("command")
          )
        )
        .for("update");
      const [record] = records;
      if (records.length !== 1 || record === undefined) {
        throw recoveryStopped("Receipt changed or no longer needs review.");
      }
      if (
        record.result === null &&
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
          and ${mailCommandReceipt.mailboxId} = ${owner.mailboxId}
          and ${mailCommandReceipt.requestId} = ${record.requestId}
          and ${commandReceiptDigest} = ${expectedDigest}
        returning "operationId"
      `);
      if (inserted.length !== 1) {
        throw recoveryStopped("Receipt changed or no longer needs review.");
      }
    }
  });
  process.stdout.write(
    "Outcome recorded. No operation was retried. Inspect again before switching.\n"
  );
} else if (operation === "reconcile" && confirmed === "true") {
  const parsed = z
    .array(z.uuid())
    .min(1)
    .max(25)
    .safeParse(interrupted?.split(",").map((id) => id.trim()));
  if (!parsed.success || new Set(parsed.data).size !== parsed.data.length) {
    throw recoveryStopped(
      "Supply 1 to 25 distinct operation UUIDs from inspect."
    );
  }
  const ids = parsed.data;
  await db.transaction(async (tx) => {
    const state = await lockRecoveryOwnership(tx);
    if (state.target === null && state.owner !== "production") {
      throw recoveryStopped("Pause the mailbox before reconciliation.");
    }
    const removed = await tx
      .delete(admission)
      .where(
        and(
          scope,
          inArray(admission.id, ids),
          sql`${admission.epoch} <= ${status.epoch}`,
          sql`${admission.startedAt} < timezone('UTC', now()) - interval '1 hour'`
        )
      )
      .returning({ id: admission.id });
    if (removed.length !== ids.length) {
      throw recoveryStopped(
        "Every operation must still be pending for this mailbox and over one hour old. No operations were cleared."
      );
    }
  });
  process.stdout.write(
    `Cleared ${ids.length} reviewed operation(s). Inspect before requesting production.\n`
  );
} else {
  throw recoveryStopped("Invalid recovery operation.");
}
