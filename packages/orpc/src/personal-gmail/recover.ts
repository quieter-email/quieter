import { db } from "@quieter/database/client";
import {
  gmailComposeOperation,
  mailboxAgentEffect,
  personalGmailReconciliation,
  mailbox,
  personalGmailAdmission as admission,
  personalGmailOwnership as ownership,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { abandonedSubmission, unreviewedReceipt } from "./blockers";
import {
  getPersonalGmailRecoveryStatus,
  recoverPersonalGmailToProduction,
} from "./ownership";

const reviewableReceipt = (kind: "action" | "compose") =>
  kind === "action"
    ? eq(mailboxAgentEffect.status, "uncertain")
    : sql`${gmailComposeOperation.operationKey} not like 'lock:%' and (
        ${gmailComposeOperation.status} = 'unknown'
        or (${abandonedSubmission})
      )`;

const [operation, version, interrupted, confirmed, outcome] =
  process.argv.slice(2);
const subject = requireServerEnv("QUIETER_PERSONAL_GMAIL_SUBJECT");
if (serverEnv.QUIETER_DEPLOYMENT_ENV !== "production") {
  throw new Error("Expected the production coordinator.");
}
const [account] = await db
  .select({
    mailboxId: ownership.mailboxId,
    userId: mailbox.ownerUserId,
  })
  .from(ownership)
  .innerJoin(mailbox, eq(ownership.mailboxId, mailbox.id))
  .where(eq(ownership.googleSubject, subject));
if (!account?.userId) {
  throw new Error("No matching enrollment.");
}
const owner = { mailboxId: account.mailboxId, userId: account.userId };
const status = await getPersonalGmailRecoveryStatus(owner);
if (!status) {
  throw new Error("No connected mailbox.");
}
const scope = eq(admission.mailboxId, owner.mailboxId);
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
  for (const blocker of status.blockers) {
    process.stdout.write(`${blocker}\n`);
  }
} else if (version !== String(status.epoch)) {
  throw new Error("Inspect the current version first.");
} else if (operation === "return") {
  const result = await recoverPersonalGmailToProduction({
    ...owner,
    expectedEpoch: status.epoch,
    requestId: crypto.randomUUID(),
  });
  if (result?.phase !== "active" || result.owner !== "production") {
    throw new Error("The mailbox has not finished draining.");
  }
  process.stdout.write(`Production active at version ${result.epoch}.\n`);
} else if (operation === "record-outcome" && confirmed === "true") {
  const [kind, id, revision] = z
    .tuple([
      z.enum(["action", "compose"]),
      z.uuid(),
      z.coerce.number().int().positive(),
    ])
    .parse(interrupted?.split("/"));
  const table = kind === "action" ? mailboxAgentEffect : gmailComposeOperation;
  const decision = z.enum(["applied", "not-applied"]).parse(outcome);
  const workflowRunId = z.string().regex(/^\d+$/u).parse(process.argv[7]);
  await db.transaction(async (tx) => {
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
    if (state?.epoch !== status.epoch) {
      throw new Error("The mailbox version changed.");
    }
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
      throw new Error("Receipt changed or no longer needs review.");
    }
    if (
      record.status === "submitting" &&
      state.target === null &&
      state.owner !== "production"
    ) {
      throw new Error(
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
  });
  process.stdout.write(
    "Outcome recorded. No operation was retried. Inspect again before switching.\n"
  );
} else if (operation === "reconcile" && confirmed === "true") {
  const id = z.uuid().parse(interrupted);
  await db.transaction(async (tx) => {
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
      (state.target === null && state.owner !== "production")
    ) {
      throw new Error("Pause the mailbox before reconciliation.");
    }
    const removed = await tx
      .delete(admission)
      .where(
        and(
          scope,
          eq(admission.id, id),
          sql`${admission.epoch} <= ${status.epoch}`,
          sql`${admission.startedAt} < timezone('UTC', now()) - interval '1 hour'`
        )
      )
      .returning({ id: admission.id });
    if (removed.length !== 1) {
      throw new Error("Expected one confirmed interrupted operation.");
    }
  });
  process.stdout.write(
    "Cleared one reviewed operation. Inspect before requesting production.\n"
  );
} else {
  throw new Error("Invalid recovery operation.");
}
