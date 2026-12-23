import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import type { DatabaseExecutor } from "@quieter/database/client";
import {
  mailboxAgentRevision,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { autoLabelSettingsSchema } from "@quieter/mail/auto-label";
import { and, eq, isNull } from "drizzle-orm";

import { listConnectors } from "../connectors/service";
import { gmailAutoLabelRules } from "../gmail-labels";
import type { MailRequestContext } from "../gmail-request";
import { actionConnectionIds } from "../mail-agent/authority";
import { agentDigest, getAgentAccounts } from "../mail-agent/catalog";
import { connectorMentionPattern } from "../mail-agent/contracts";
import { labelsMailOperations } from "../mail/labels";
import {
  getEffectiveMailboxAutomationPreference,
  getMailboxAutomationPreferences,
} from "../mailbox/preference-values";
import { unsupportedPersonalTool } from "./admission";

type ReviewRequest = {
  buildId: string | null;
  expectedEpoch: number;
  requestId: string;
};
type ReviewScope = {
  mailboxId: string;
  request: ReviewRequest;
  userId: string;
};

const readLabelRules = async (
  context: MailRequestContext,
  mailboxId: string
) => {
  if (
    !(await getEffectiveMailboxAutomationPreference(
      mailboxId,
      "autoLabelEnabled"
    ))
  ) {
    return null;
  }
  const labels = await labelsMailOperations.listLabels({
    context,
    input: { mailboxId },
  });
  return gmailAutoLabelRules(
    labels.filter((label) => label.provider === "gmail")
  ).toSorted((a, b) => a.id.localeCompare(b.id));
};

const readAccounts = async (userId: string, database: DatabaseExecutor) => {
  const [accounts, { connectors }] = await Promise.all([
    getAgentAccounts(userId, database),
    listConnectors(userId, database),
  ]);
  const connected = new Set(
    connectors.flatMap((connector) =>
      connector.accounts.flatMap((account) =>
        connector.isConfigured && account.status === "connected"
          ? [account.id]
          : []
      )
    )
  );
  return new Map(
    accounts.map((account) => [
      account.connectionId,
      {
        available:
          account.status === "connected" &&
          (account.provider === "google_calendar" ||
            connected.has(account.connectionId)),
        label: account.label,
      },
    ])
  );
};

// Reads only the database, so a switch can repeat it inside its transaction.
const buildReview = async (
  { mailboxId, request, userId }: ReviewScope,
  labelRules: Awaited<ReturnType<typeof readLabelRules>>,
  database: DatabaseExecutor
) => {
  const revision = {
    id: mailboxAgentRevision.id,
    specification: mailboxAgentRevision.specification,
  };
  const enabled = (
    setting: typeof mailboxQuickAction | typeof mailboxPersonalAgentSetting
  ) =>
    and(
      eq(setting.mailboxId, mailboxId),
      eq(setting.userId, userId),
      isNull(setting.memberId),
      eq(setting.enabled, true)
    );
  const active = (
    setting: typeof mailboxQuickAction | typeof mailboxPersonalAgentSetting
  ) =>
    and(
      eq(mailboxAgentRevision.mailboxId, mailboxId),
      eq(mailboxAgentRevision.createdByUserId, userId),
      eq(mailboxAgentRevision.id, setting.activeRevisionId)
    );
  const [preferences, quick, reviewed] = await Promise.all([
    getMailboxAutomationPreferences(mailboxId, database),
    database
      .select({ ...revision, title: mailboxQuickAction.title })
      .from(mailboxQuickAction)
      .leftJoin(mailboxAgentRevision, active(mailboxQuickAction))
      .where(enabled(mailboxQuickAction))
      .orderBy(mailboxQuickAction.id),
    database
      .select(revision)
      .from(mailboxPersonalAgentSetting)
      .leftJoin(mailboxAgentRevision, active(mailboxPersonalAgentSetting))
      .where(enabled(mailboxPersonalAgentSetting)),
  ]);
  const labels = preferences.autoLabelEnabled ? (labelRules ?? []) : [];
  const rules = [...quick, ...reviewed.map((row) => ({ ...row, title: null }))];
  const problems: string[] = [];
  if (preferences.autoLabelEnabled && labelRules === null) {
    problems.push("Automatic labeling changed. Review the label rules again.");
  }
  for (const label of labels) {
    if (
      label.autoLabel &&
      !autoLabelSettingsSchema.safeParse(label.autoLabel).success
    ) {
      problems.push(
        `Review the label rule for “${label.name}” before switching.`
      );
    }
  }
  const summaries = rules.map(({ title, specification }) => {
    const parsed = actionSpecificationSchema.safeParse(specification);
    if (!parsed.success || parsed.data.mailboxId !== mailboxId) {
      const name = title || "Untitled Action";
      problems.push(`Review or disable “${name}” before switching.`);
      return { connections: [], name };
    }
    const name = (title || parsed.data.review.summary).replaceAll(
      connectorMentionPattern,
      "connected account"
    );
    if (parsed.data.automation?.tools.some(unsupportedPersonalTool) === true) {
      problems.push(
        `Disable “${name}” before switching. Personal staging cannot send automated mail, schedule work or make bulk changes.`
      );
    }
    return { connections: actionConnectionIds(parsed.data), name };
  });
  const accounts = summaries.some(({ connections }) => connections.length > 0)
    ? await readAccounts(userId, database)
    : null;
  const actions = summaries.map(({ connections, name }) => {
    const names = connections.flatMap((id) => {
      const account = accounts?.get(id);
      if (account?.available !== true) {
        problems.push(
          `Reconnect ${account?.label ?? "the missing account"} for “${name}” or disable the Action.`
        );
      }
      return account ? [account.label] : [];
    });
    return { accounts: names, name };
  });
  return {
    actions,
    digest: agentDigest({
      actions,
      labels,
      mailboxId,
      preferences,
      request,
      revisions: rules.map(({ id }) => id),
    }),
    labels: labels.map(({ name }) => name),
    preferences,
    problems,
  };
};

export const reviewPersonalGmail = async (
  context: MailRequestContext,
  mailboxId: string,
  request: ReviewRequest
) => {
  const labelRules = await readLabelRules(context, mailboxId);
  return await buildReview(
    { mailboxId, request, userId: context.userId },
    labelRules,
    db
  );
};

export const verifyPersonalGmailReview = async (
  context: MailRequestContext,
  mailboxId: string,
  request: ReviewRequest,
  digest: string | undefined
) => {
  const labelRules = await readLabelRules(context, mailboxId);
  const matches = async (database: DatabaseExecutor) => {
    const review = await buildReview(
      { mailboxId, request, userId: context.userId },
      labelRules,
      database
    );
    if (review.problems.length > 0 || review.digest !== digest) {
      return null;
    }
    return {
      ...review.preferences,
      epoch: request.expectedEpoch + 1,
      labelRuleDigests:
        review.preferences.autoLabelEnabled && labelRules
          ? labelRules.map(agentDigest)
          : [],
    };
  };
  return (await matches(db)) ? matches : null;
};
