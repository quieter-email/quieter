import { ORPCError } from "@orpc/server";
import { db } from "@quieter/database/client";
import {
  apikey,
  invitation,
  gmailCredential,
  gmailWatchState,
  mailbox,
  member,
  organization,
  teamEnvironment,
  user,
} from "@quieter/database/schema";
import { serverEnv } from "@quieter/env/server";
import { reportError } from "@quieter/observability";
import { and, eq } from "drizzle-orm";

import { enqueueMailDispatch } from "../mail-dispatch";
import { signalGmailMailbox } from "../mailbox/gmail-mailbox-signal";
import type { HostedEnvironment } from "./authority";
import { productionAuthority } from "./remote";
import { productionTeamEnvironment } from "./team-authority";

type Database = Pick<typeof db, "select">;
type TeamMember = { organizationId: string; userId: string };
export type TeamEnvironmentStatus =
  | { kind: "unknown" }
  | {
      kind: "linked";
      here: HostedEnvironment;
      holder: HostedEnvironment;
      finishingBy: string | null;
      canMove: boolean;
    };

const stagingTeam = async (
  database: Database,
  organizationId: string,
  actorEmail: string | null,
  to?: HostedEnvironment
) => {
  const { QUIETER_GMAIL_LIVE_SECRET: secret, QUIETER_GMAIL_LIVE_URL: url } =
    serverEnv;
  if (!secret?.trim() || !url) {
    throw new ORPCError("SERVICE_UNAVAILABLE");
  }
  const accounts = await database
    .select({
      epoch: gmailWatchState.liveEpoch,
      id: mailbox.id,
      subject: gmailCredential.googleSubject,
    })
    .from(mailbox)
    .innerJoin(gmailCredential, eq(gmailCredential.mailboxId, mailbox.id))
    .leftJoin(gmailWatchState, eq(gmailWatchState.mailboxId, mailbox.id))
    .where(eq(mailbox.organizationId, organizationId));
  const status = await productionAuthority({ secret, url }).team({
    actorEmail,
    organizationId,
    subjects: accounts.map((row) => row.subject),
    to,
  });
  return { accounts, status };
};

export const isTeamActive = async (
  organizationId: string | null,
  database: Database = db
) => {
  const here = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (
    !organizationId ||
    here === "local" ||
    serverEnv.QUIETER_SELF_HOSTED === true
  ) {
    return true;
  }
  if (here === "production") {
    const [row] = await database
      .select({ holder: teamEnvironment.holder })
      .from(teamEnvironment)
      .where(eq(teamEnvironment.organizationId, organizationId));
    return row?.holder !== "staging";
  }
  const { status } = await stagingTeam(database, organizationId, null);
  return status === null || status.holder === here;
};

export const assertTeamActive = async (
  organizationId: string | null,
  database: Database = db
) => {
  if (!(await isTeamActive(organizationId, database))) {
    throw new ORPCError("FORBIDDEN", {
      message:
        "This team is active on the other site. Switch it back in team settings.",
    });
  }
};

const changeOrRead = async (
  { organizationId, userId }: TeamMember,
  to?: HostedEnvironment
): Promise<TeamEnvironmentStatus | null> => {
  const here = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (here === "local" || serverEnv.QUIETER_SELF_HOSTED === true) {
    if (to) {
      throw new ORPCError("FORBIDDEN");
    }
    return null;
  }
  const [actor] = await db
    .select({
      email: user.email,
      role: member.role,
      verified: user.emailVerified,
    })
    .from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(
      and(eq(member.organizationId, organizationId), eq(member.userId, userId))
    );
  if (actor === undefined) {
    throw new ORPCError("FORBIDDEN");
  }
  const actorEmail =
    actor.verified && actor.role.split(",").includes("owner")
      ? actor.email.toLowerCase()
      : null;
  if (to && !actorEmail) {
    throw new ORPCError("FORBIDDEN");
  }
  const { accounts, status } =
    here === "staging"
      ? await stagingTeam(db, organizationId, actorEmail, to)
      : {
          accounts: [],
          status: await productionTeamEnvironment(
            here,
            { actorEmail, organizationId, subjects: [], to },
            async (mailboxId) => {
              await signalGmailMailbox({ kind: "sync", mailboxId });
            }
          ),
        };
  if (!status) {
    return null;
  }
  const { holder, canMove, finishingBy } = status;
  if (here === "staging" && holder === here) {
    const epochs = new Map(
      status.epochs.map((row) => [row.subject, row.epoch])
    );
    for (const account of accounts) {
      if ((epochs.get(account.subject) ?? 0) <= (account.epoch ?? 0)) {
        continue;
      }
      try {
        const queued = await enqueueMailDispatch(db, {
          kind: "gmail",
          mailboxId: account.id,
          tasks: ["sync"],
        });
        if (!queued) {
          await signalGmailMailbox({ kind: "sync", mailboxId: account.id });
        }
      } catch (error) {
        reportError(error, { operation: "team-environment:wake" });
      }
    }
  }
  return { canMove, finishingBy, here, holder, kind: "linked" };
};

export const readTeamEnvironment = async (
  input: TeamMember
): Promise<TeamEnvironmentStatus | null> => {
  try {
    return await changeOrRead(input);
  } catch (error) {
    if (!(error instanceof ORPCError && error.code === "FORBIDDEN")) {
      reportError(error, { operation: "team-environment:read" });
    }
    return { kind: "unknown" };
  }
};

export const moveTeamEnvironment = async (
  input: TeamMember & { to: HostedEnvironment }
) => await changeOrRead(input, input.to);

export const isAuthTeamActive = async (
  target: {
    organizationId?: string | null;
    organizationSlug?: string;
    invitationId?: string;
    keyId?: string;
  },
  activeOrganizationId?: string | null
) => {
  let { organizationId } = target;
  if (target.invitationId) {
    const [row] = await db
      .select({ id: invitation.organizationId })
      .from(invitation)
      .where(eq(invitation.id, target.invitationId));
    organizationId = row?.id;
  } else if (target.keyId) {
    const [row] = await db
      .select({ id: apikey.referenceId })
      .from(apikey)
      .where(eq(apikey.id, target.keyId));
    organizationId = row?.id;
  } else if (!organizationId && target.organizationSlug) {
    const [row] = await db
      .select({ id: organization.id })
      .from(organization)
      .where(eq(organization.slug, target.organizationSlug));
    organizationId = row?.id;
  }
  return await isTeamActive(organizationId ?? activeOrganizationId ?? null);
};
