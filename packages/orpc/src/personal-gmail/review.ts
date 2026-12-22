import { actionSpecificationSchema } from "@quieter/ai/action-specification";
import { db } from "@quieter/database/client";
import {
  mailboxAgentRevision,
  mailboxPersonalAgentSetting,
  mailboxQuickAction,
} from "@quieter/database/schema";
import { autoLabelSettingsSchema } from "@quieter/mail/auto-label";
import { and, eq, isNull } from "drizzle-orm";

import { listConnectors } from "../connectors/service";
import type { MailRequestContext } from "../gmail-request";
import { agentDigest, getAgentAccounts } from "../mail-agent/catalog";
import { connectorMentionPattern } from "../mail-agent/contracts";
import { labelsMailOperations } from "../mail/labels";
import { getEffectiveMailboxAutomationPreference } from "../mailbox/preference-values";
import { unsupportedPersonalTool } from "./admission";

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
    return [];
  }
  const labels = await labelsMailOperations.listLabels({
    context,
    input: { mailboxId },
  });
  return labels
    .flatMap((label) =>
      label.provider === "gmail" &&
      label.type === "user" &&
      label.autoLabel?.enabled !== false
        ? [
            {
              description: label.description,
              id: label.id,
              inclusionCriteria: label.inclusionCriteria,
              name: label.name,
              rule: label.autoLabel,
            },
          ]
        : []
    )
    .toSorted((a, b) => a.id.localeCompare(b.id));
};

const readAccounts = async (userId: string) => {
  const [accounts, { connectors }] = await Promise.all([
    getAgentAccounts(userId),
    listConnectors(userId),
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

export const reviewPersonalGmail = async (
  context: MailRequestContext,
  mailboxId: string,
  request: { buildId: string | null; expectedEpoch: number; requestId: string }
) => {
  const { userId } = context;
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
  const [labels, quick, reviewed] = await Promise.all([
    readLabelRules(context, mailboxId),
    db
      .select({ ...revision, title: mailboxQuickAction.title })
      .from(mailboxQuickAction)
      .leftJoin(mailboxAgentRevision, active(mailboxQuickAction))
      .where(enabled(mailboxQuickAction))
      .orderBy(mailboxQuickAction.id),
    db
      .select(revision)
      .from(mailboxPersonalAgentSetting)
      .leftJoin(mailboxAgentRevision, active(mailboxPersonalAgentSetting))
      .where(enabled(mailboxPersonalAgentSetting)),
  ]);
  const rules = [...quick, ...reviewed.map((row) => ({ ...row, title: null }))];
  const problems: string[] = [];
  for (const label of labels) {
    if (label.rule && !autoLabelSettingsSchema.safeParse(label.rule).success) {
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
    const connections = new Set([
      ...parsed.data.connectors.map((connector) => connector.connectionId),
      ...(parsed.data.automation?.connectionIds ?? []),
    ]);
    return { connections: [...connections], name };
  });
  const accounts = summaries.some(({ connections }) => connections.length > 0)
    ? await readAccounts(userId)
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
      request,
      revisions: rules.map(({ id }) => id),
    }),
    labels: labels.map(({ name }) => name),
    problems,
  };
};
