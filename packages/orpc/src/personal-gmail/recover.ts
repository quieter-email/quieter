import { db } from "@quieter/database/client";
import {
  mailbox,
  personalGmailAdmission as admission,
  personalGmailOwnership as ownership,
} from "@quieter/database/schema";
import { requireServerEnv, serverEnv } from "@quieter/env/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getPersonalGmailStatus, switchPersonalGmail } from "./ownership";

const [operation, version, interrupted, confirmed] = process.argv.slice(2);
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
const status = await getPersonalGmailStatus(owner);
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
  for (const blocker of status.blockers) {
    process.stdout.write(`${blocker}\n`);
  }
} else if (version !== String(status.epoch)) {
  throw new Error("Inspect the current version first.");
} else if (operation === "return") {
  const result = await switchPersonalGmail({
    ...owner,
    buildId: null,
    expectedEpoch: status.epoch,
    requestId: crypto.randomUUID(),
    target: "production",
  });
  if (result?.phase !== "active" || result.owner !== "production") {
    throw new Error("The mailbox has not finished draining.");
  }
  process.stdout.write(`Production active at version ${result.epoch}.\n`);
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
