import { db } from "@quieter/database/client";
import type { DatabaseClient } from "@quieter/database/client";
import {
  waitlistAccessNotice,
  waitlistSettingRevision,
  waitlistSignup,
} from "@quieter/database/schema";
import { and, asc, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";

const defaultWaitlistOpen = true;
const waitlistIntakeSchema = z.object({ waitlistOpen: z.boolean() });
export const waitlistRevisionId = z.number().int().positive();
export const waitlistSettingsSchema = waitlistIntakeSchema.extend({
  revisionId: waitlistRevisionId.nullable(),
});
export const canonicalWaitlistEmail = sql<string>`lower(${waitlistSignup.email} collate "C")`;

const revisionFields = {
  actorName: waitlistSettingRevision.actorName,
  actorReference: waitlistSettingRevision.actorReference,
  changedAt: waitlistSettingRevision.changedAt,
  id: waitlistSettingRevision.id,
  waitlistOpen: waitlistSettingRevision.waitlistOpen,
};

const latestWaitlistRevision = (database: Pick<DatabaseClient, "select">) =>
  database
    .select({
      revisionId: waitlistSettingRevision.id,
      waitlistOpen: waitlistSettingRevision.waitlistOpen,
    })
    .from(waitlistSettingRevision)
    .orderBy(desc(waitlistSettingRevision.id))
    .limit(1);

export const getWaitlistSettings = async (
  database: Pick<DatabaseClient, "select">
) => {
  const [revision] = await latestWaitlistRevision(database);
  return waitlistSettingsSchema.parse(
    revision ?? { revisionId: null, waitlistOpen: defaultWaitlistOpen }
  );
};

export const listWaitlistHistory = async (
  database: DatabaseClient,
  before: number | undefined
) => {
  const pageSize = 20;
  const rows = await database
    .select(revisionFields)
    .from(waitlistSettingRevision)
    .where(
      before === undefined ? undefined : lt(waitlistSettingRevision.id, before)
    )
    .orderBy(desc(waitlistSettingRevision.id))
    .limit(pageSize + 1);
  return {
    nextBefore: rows.length > pageSize ? rows[pageSize - 1]?.id : undefined,
    rows: rows.slice(0, pageSize),
  };
};

export const getOperatorReference = async (userId: string) => {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(userId)
  );
  return new Uint8Array(hash).toHex().slice(0, 16);
};

export const changeWaitlistSettings = async ({
  actor,
  database,
  revisionId,
  waitlistOpen,
}: {
  actor: { id: string; name: string };
  database: DatabaseClient;
  revisionId: number | null;
  waitlistOpen: boolean;
}) => {
  const actorReference = await getOperatorReference(actor.id);
  return await database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select pg_advisory_xact_lock(hashtextextended('quieter:waitlist-intake', 0))`
    );
    const current = await getWaitlistSettings(transaction);
    if (current.waitlistOpen === waitlistOpen) {
      return current;
    }
    if (current.revisionId !== revisionId) {
      return null;
    }
    const [revision] = await transaction
      .insert(waitlistSettingRevision)
      .values({
        actorName: actor.name,
        actorReference,
        actorUserId: actor.id,
        waitlistOpen,
      })
      .returning({
        revisionId: waitlistSettingRevision.id,
        waitlistOpen: waitlistSettingRevision.waitlistOpen,
      });
    return waitlistSettingsSchema.parse(revision);
  });
};

export const recordWaitlistSignup = async (
  email: string
): Promise<{ status: "closed" } | { email: string; status: "accepted" }> => {
  const canonicalEmail = email.toLowerCase();
  // The pause check and signup share a snapshot. Older spellings stay in place.
  const [intake] = await db.execute(sql`with intake as (
    select case when revision.id is null then ${defaultWaitlistOpen}::boolean
                else revision."waitlistOpen" end as "waitlistOpen"
    from (values (1)) as singleton
    left join lateral (${latestWaitlistRevision(db)}) as revision on true
  ), signup as (
    insert into ${waitlistSignup} ("createdAt", "email")
    select ${new Date().toISOString()}::timestamp, ${canonicalEmail}
    from intake where "waitlistOpen" is true
      and not exists (
        select 1 from ${waitlistSignup} where ${canonicalWaitlistEmail} = ${canonicalEmail}
      )
    on conflict ("email") do nothing
  )
  select "waitlistOpen" from intake`);

  const { waitlistOpen } = waitlistIntakeSchema.parse(intake);
  return waitlistOpen ? { email, status: "accepted" } : { status: "closed" };
};

export const waitlistReviewStatuses = ["pending", "approved", "sent"] as const;

export const listWaitlistApplicants = async ({
  database,
  filter,
  operatorId,
  after,
  search,
}: {
  database: DatabaseClient;
  filter: (typeof waitlistReviewStatuses)[number];
  operatorId: string;
  after: { createdAt: Date; email: string } | undefined;
  search: string;
}) => {
  const pageSize = 20;
  const operatorReference = await getOperatorReference(operatorId);
  const applicants = database
    .selectDistinctOn([canonicalWaitlistEmail], {
      createdAt: waitlistSignup.createdAt,
      email: canonicalWaitlistEmail.as("canonical_email"),
    })
    .from(waitlistSignup)
    .where(
      search === ""
        ? undefined
        : sql`strpos(${canonicalWaitlistEmail}, ${search.toLowerCase()}) > 0`
    )
    .orderBy(
      asc(canonicalWaitlistEmail),
      asc(waitlistSignup.createdAt),
      asc(waitlistSignup.email)
    )
    .as("applicants");
  const statusFilter = {
    approved: and(
      isNotNull(waitlistAccessNotice.email),
      isNull(waitlistAccessNotice.recordedSentAt)
    ),
    pending: isNull(waitlistAccessNotice.email),
    sent: isNotNull(waitlistAccessNotice.recordedSentAt),
  };
  const rows = await database
    .select({
      approvedAt: waitlistAccessNotice.approvedAt,
      approvedByName: waitlistAccessNotice.approvedByName,
      approvedByReference: waitlistAccessNotice.approvedByReference,
      createdAt: applicants.createdAt,
      email: applicants.email,
      recordedSentAt: waitlistAccessNotice.recordedSentAt,
    })
    .from(applicants)
    .leftJoin(
      waitlistAccessNotice,
      eq(applicants.email, waitlistAccessNotice.email)
    )
    .where(
      and(
        statusFilter[filter],
        after === undefined
          ? undefined
          : sql`(${applicants.createdAt}, ${applicants.email}) > (${after.createdAt.toISOString()}::timestamp, ${after.email})`
      )
    )
    .orderBy(asc(applicants.createdAt), asc(applicants.email))
    .limit(pageSize + 1);
  const last = rows.length > pageSize ? rows[pageSize - 1] : undefined;
  return {
    nextAfter:
      last === undefined
        ? undefined
        : { createdAt: last.createdAt, email: last.email },
    rows: rows
      .slice(0, pageSize)
      .map(({ approvedByReference, ...applicant }) => ({
        ...applicant,
        canRecordSent:
          approvedByReference === operatorReference &&
          applicant.recordedSentAt === null,
      })),
  };
};

export const updateWaitlistNotice = async ({
  action,
  actor,
  database,
  email,
}: {
  action: "approve" | "record-sent";
  actor: { id: string; name: string };
  database: DatabaseClient;
  email: string;
}): Promise<"approved" | "sent" | "missing" | "claimed"> => {
  const canonicalEmail = email.toLowerCase();
  const actorReference = await getOperatorReference(actor.id);
  if (action === "approve") {
    const applicant = database
      .select({ email: waitlistSignup.email })
      .from(waitlistSignup)
      .where(eq(canonicalWaitlistEmail, canonicalEmail))
      .orderBy(asc(waitlistSignup.createdAt), asc(waitlistSignup.email))
      .limit(1);
    await database.execute(sql`
      insert into ${waitlistAccessNotice} ("email", "approvedByName", "approvedByReference", "signupEmail")
      select ${canonicalEmail}, ${actor.name}, ${actorReference}, email from (${applicant}) as applicant
      on conflict ("email") do nothing
    `);
  } else {
    await database
      .update(waitlistAccessNotice)
      .set({ recordedSentAt: new Date() })
      .where(
        and(
          eq(waitlistAccessNotice.email, canonicalEmail),
          eq(waitlistAccessNotice.approvedByReference, actorReference),
          isNull(waitlistAccessNotice.recordedSentAt)
        )
      );
  }
  const [notice] = await database
    .select({
      approvedByReference: waitlistAccessNotice.approvedByReference,
      recordedSentAt: waitlistAccessNotice.recordedSentAt,
    })
    .from(waitlistAccessNotice)
    .where(eq(waitlistAccessNotice.email, canonicalEmail));
  if (notice === undefined) {
    return "missing";
  }
  if (notice.approvedByReference !== actorReference) {
    return "claimed";
  }
  return notice.recordedSentAt === null ? "approved" : "sent";
};
