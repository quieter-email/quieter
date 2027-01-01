import { ORPCError } from "@orpc/server";
import { filterMcpMailboxes } from "@quieter/auth/mcp";
import type { McpAccess } from "@quieter/auth/mcp";
import { mcpAccountActions } from "@quieter/auth/mcp-account-actions";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import type { OrpcContext } from "../context";
import { quickActionInputs } from "../mail-agent/contracts";
import { authorizeAccountChange, mcpAuthorizationSchema } from "./approval";
import { bulkMailTools, chatBulkMailPrepareSchema } from "./bulk-mail";
import type { ActionPolicy, ActionSpec } from "./catalog";
import { orpcActions, parseActionInput, resolveOrpcAction } from "./catalog";
import type {
  AccountActionApproval,
  AccountActionRegistrar,
  ActionResult,
} from "./contracts";
import {
  chatWorkflowGuide,
  mcpMailWorkflowGuide,
  mcpSendApproval,
  mcpWorkflowGuide,
  workflowGuideUri,
} from "./guide";
import {
  backfillScopeSchema,
  composeFields,
  composeRecipientsSchema,
  getMailChangePolicy,
  listThreadsInputSchema,
  movesMailToSpam,
  managedRuleBackfillPreviewSchema,
  prepareMailInput,
  previewManagedRuleChange,
  previewPreparedMailInput,
  previewSavedAutomationChange,
  serializeMailAttachment,
  withMailLinks,
} from "./mail";
import { registerTransactionalMailDeliveryTools } from "./transactional-delivery";
import { registerTransactionalMailSendTool } from "./transactional-send";

const CHAT_INLINE_ATTACHMENT_BYTES = 12 * 1024;

const catalog = new Map(
  Object.entries(orpcActions).flatMap(([domain, actions]) =>
    Object.entries<ActionSpec>(actions).flatMap(([name, spec]) => {
      if (spec === "internal") {
        return [];
      }
      const [policy, description] = spec;
      const action = `${domain}.${name}`;
      return [[action, { action, description, domain, policy }] as const];
    })
  )
);

const mailOnlyActions = new Set<string>([
  "mail.applyChanges",
  "mail.applySnooze",
  "mail.createLabel",
  "mail.deleteDraft",
  "mail.deleteLabel",
  "mail.getAttachment",
  "mail.getComposeSendStatus",
  "mail.getDraft",
  "mail.getHeldSend",
  "mail.getMessageInspector",
  "mail.getThread",
  "mail.listGmailUnreadCounts",
  "mail.listLabels",
  "mail.listMailboxes",
  "mail.listManagedLabelCounts",
  "mail.listThreads",
  "mail.markMessageAsRead",
  "mail.markMessageAsUnread",
  "mail.markThreadAsRead",
  "mail.markThreadAsUnread",
  "mail.moveMessageToTrash",
  "mail.moveThreadToTrash",
  "mail.previewUnsubscribe",
  "mail.saveDraft",
  "mail.sendDraft",
  "mail.sendMessage",
  "mail.undoSend",
  "mail.unsubscribeFromMessage",
  "mail.untrashMessage",
  "mail.untrashThread",
  "mail.updateLabel",
  "mail.updateLabelDetails",
  "mail.updateMessageLabels",
  "mail.updateThreadLabels",
] satisfies `mail.${keyof typeof orpcActions.mail}`[]);

const scopedMailboxLists = new Set([
  "mail.listGmailUnreadCounts",
  "mail.listMailboxes",
]);
const unrestrictedMailboxActions = new Set([
  "ai.exportMemory",
  "ai.memories",
  "chat.reply",
  "mail.createUpdateConnection",
  "mailAgent.activate",
  "mailAgent.review",
  "mailAgent.run",
  "mailDomains.remove",
  "onboarding.complete",
  "organization.listMailRecipientSuppressions",
  "organization.listMailSuppressionAudit",
  "organization.reconcileMailMessageDelivery",
  "organization.suppressMailRecipient",
  "organization.unsuppressMailRecipient",
  "team.delete",
]);
const accountOnlyDomains = new Set([
  "account",
  "accountPreferences",
  "billing",
  "calendar",
  "connectors",
  "mailSnippets",
  "organization",
  "organizationMailUsage",
  "team",
]);
const changesMailAutomation = new Set([
  "mail.createGmailSenderRule",
  "mail.deleteGmailSenderRule",
  "mail.createManagedRule",
  "mail.deleteManagedRule",
  "mail.reorderManagedRules",
  "mail.setManagedRuleEnabled",
  "mail.startManagedRuleBackfill",
  "mail.updateManagedRule",
  "mailAgent.activate",
  "mailAgent.create",
  "mailAgent.retry",
  "mailAgent.run",
  "mailAgent.update",
]);

const isMailboxRule = (action: string) =>
  action.includes("ManagedRule") || action.includes("GmailSenderRule");

const permitsMcpAction = (
  access: McpAccess | undefined,
  {
    action,
    domain,
    policy,
  }: { action: string; domain: string; policy: ActionPolicy }
) => {
  if (access === undefined) {
    return true;
  }
  const { mailboxes, permissions, features } = access;
  if (mailboxes.kind !== "all" && unrestrictedMailboxActions.has(action)) {
    return false;
  }
  if (domain === "mailAgent" && policy === "delete" && !permissions.delete) {
    return false;
  }
  if (
    (changesMailAutomation.has(action) || action === "chat.reply") &&
    (!permissions.delete || !permissions.send)
  ) {
    return false;
  }
  if (domain === "calendar" && features) {
    return (
      features.calendar === "manage" ||
      (features.calendar === "read" && policy === "read")
    );
  }
  if (features && (domain === "mailAgent" || isMailboxRule(action))) {
    if (features.actions === "none") {
      return false;
    }
    if (policy === "read") {
      return true;
    }
    if (features.actions !== "manage") {
      return false;
    }
    if (domain === "mailAgent") {
      // Reviewed and manual runs can use connected tools outside the mail Action planner.
      return (
        action === "mailAgent.create" ||
        action === "mailAgent.deleteAction" ||
        action === "mailAgent.retry" ||
        action === "mailAgent.update" ||
        action === "mailAgent.pause" ||
        (access.level !== "mail" &&
          permissions.manage &&
          features.calendar === "manage")
      );
    }
  }
  if (domain === "agentInboxes") {
    if (mailboxes.kind !== "all" || !permissions.manage) {
      return false;
    }
    if (action === "agentInboxes.setSending") {
      return permissions.send;
    }
    if (action === "agentInboxes.revoke" || action === "agentInboxes.retire") {
      return permissions.delete;
    }
    return true;
  }
  if (domain === "billing" || domain === "organizationMailUsage") {
    return permissions.billing;
  }
  if (
    action === "chat.reply" &&
    (!permissions.billing ||
      (features &&
        (features.actions !== "manage" || features.calendar !== "manage")))
  ) {
    return false;
  }
  if (policy === "send" || action === "scheduledSends.reschedule") {
    return permissions.send;
  }
  if (action === "mail.updateLabelDetails") {
    return permissions.manage;
  }
  if (
    (policy === "delete" || policy === "bulk_delete") &&
    (domain === "mail" ||
      action === "team.delete" ||
      action === "mailDomains.remove") &&
    !permissions.delete
  ) {
    return false;
  }
  return (
    permissions.manage ||
    policy === "read" ||
    mailOnlyActions.has(action) ||
    domain === "scheduledSends"
  );
};

const actionInputOverrides = new Map<string, z.ZodObject>([
  ["mail.listThreads", listThreadsInputSchema],
  ["mailAgent.create", quickActionInputs.create.required({ requestId: true })],
  [
    "mailAgent.deleteAction",
    quickActionInputs.deleteAction.extend({ actionId: z.uuid() }),
  ],
  [
    "mailAgent.update",
    quickActionInputs.update.extend({ actionId: z.uuid() }).required(),
  ],
  ["mail.startManagedRuleBackfill", backfillScopeSchema],
]);
const uncertainSendSchema = z.object({
  definitiveRejection: z.literal(false).optional(),
  status: z.literal("rejected"),
});

const mailboxInputSchema = z.object({ mailboxId: z.string().nullish() });

const accountActions = new Map(
  Object.entries(mcpAccountActions).map(([name, entry]) => [
    name.replace("_", "."),
    entry,
  ])
);
for (const [action, entry] of accountActions) {
  catalog.set(action, {
    action,
    description: entry.description,
    domain: action.startsWith("team.") ? "team" : "account",
    policy: entry.policy === "bulk-delete" ? "bulk_delete" : entry.policy,
  });
}

const toolsByPolicy = {
  automation: "quieter_sensitive_change",
  bulk_delete: "quieter_sensitive_change",
  delete: "quieter_sensitive_change",
  mail_change: "quieter_change",
  read: "quieter_read",
  send: "quieter_sensitive_change",
  write: "quieter_change",
} satisfies Record<ActionPolicy, string>;

const searchAliases = new Map([
  ["actions", "action"],
  ["archive", "done"],
  ["attachments", "attachment"],
  ["automations", "automation"],
  ["delete", "trash"],
  ["email", "mail"],
  ["emails", "mail"],
  ["rules", "rule"],
  ["star", "importance"],
]);
const searchStopWords = new Set([
  "a",
  "an",
  "and",
  "for",
  "in",
  "my",
  "the",
  "to",
]);
const actionWords = (value: string) =>
  value
    .replaceAll(/(?<=[a-z])(?=[A-Z])/gu, " ")
    .toLowerCase()
    .match(/[a-z0-9]+/gu) ?? [];

const toResult = (value: unknown): ActionResult => {
  const structuredContent = { result: value ?? null };
  return {
    content: [{ text: JSON.stringify(structuredContent), type: "text" }],
    structuredContent,
  };
};

const errorResult = (message: string): ActionResult => ({
  content: [{ text: message, type: "text" }],
  isError: true,
});

const describeInput = (action: string, schema: z.ZodType) => {
  const field = composeFields.get(action);
  return z.toJSONSchema(schema, {
    io: "input",
    override: ({ jsonSchema, path, zodSchema }) => {
      if (field !== undefined) {
        const composePath = `properties.${field}`;
        const propertyPath = `${composePath}.properties`;
        switch (path.join(".")) {
          case composePath: {
            const optional = new Set([
              "attachments",
              "bodyHtml",
              "bodyText",
              "inlineImages",
              "saveStatus",
              "updatedAt",
              ...(action === "mail.saveDraft"
                ? ["recipients", "subject"]
                : ["localId"]),
            ]);
            jsonSchema.required = (jsonSchema.required ?? []).filter(
              (key) => !optional.has(key)
            );
            if (action !== "mail.saveDraft") {
              jsonSchema.required.push("sendOperationId");
              jsonSchema.anyOf = [
                { required: ["bodyText"] },
                { required: ["bodyHtml"] },
              ];
            }
            break;
          }
          case `${propertyPath}.recipients`: {
            const recipients =
              action === "mail.saveDraft"
                ? composeRecipientsSchema.partial({ to: true })
                : composeRecipientsSchema;
            const recipientInput = z.toJSONSchema(recipients, { io: "input" });
            jsonSchema.properties = recipientInput.properties;
            jsonSchema.required = recipientInput.required ?? [];
            break;
          }
          case `${propertyPath}.replyContext`: {
            jsonSchema.description =
              "For a reply, copy replyContext from the parent message in mail.getThread. Keep the original subject, optionally prefixed with 'Re:'.";
            break;
          }
          case `${propertyPath}.attachments.items`:
          case `${propertyPath}.inlineImages.items`: {
            jsonSchema.required = (jsonSchema.required ?? []).filter(
              (key) => key !== "id" && key !== "isInline" && key !== "size"
            );
            break;
          }
          case `${propertyPath}.bodyText`: {
            jsonSchema.description =
              "Plain-text message body. Provide bodyText, bodyHtml, or both.";
            break;
          }
          case `${propertyPath}.bodyHtml`: {
            jsonSchema.description =
              "Formatted HTML message body. Provide bodyHtml, bodyText, or both.";
            break;
          }
          default: {
            break;
          }
        }
      }
      if (zodSchema instanceof z.ZodFile) {
        Object.assign(
          jsonSchema,
          z.toJSONSchema(
            z.strictObject({
              base64: z.string().describe("Base64-encoded file bytes."),
            })
          )
        );
      }
    },
    unrepresentable: "any",
  });
};

const searchActionsSchema = z.strictObject({
  action: z
    .string()
    .optional()
    .describe("Exact action name to get its input schema."),
  actions: z
    .array(z.string())
    .min(1)
    .max(10)
    .optional()
    .describe("Exact action names to get their input schemas together."),
  domain: z.string().optional().describe("A domain returned by this tool."),
  query: z
    .string()
    .trim()
    .optional()
    .describe(
      "Words from the action or its description, such as 'mailbox' or 'search'."
    ),
});

const actionInputSchema = z.strictObject({
  action: z
    .string()
    .describe("An exact action name from quieter_find_actions."),
  input: z
    .record(z.string(), z.unknown())
    .default({})
    .describe(
      'Get inputSchema with quieter_find_actions({"action":"mail.listThreads"}) using the exact action name.'
    ),
});
const changeInputSchema = actionInputSchema.extend({
  authorization: mcpAuthorizationSchema
    .optional()
    .describe(
      'Place authorization beside action and input. After confirmation, copy {"intent":"approved","token":"..."} from the preview. Use {"intent":"explicit"} for requested small deletions.'
    ),
});

export const permitsAccountActionInput = (
  access: McpAccess | undefined,
  action: string,
  input: unknown
) => {
  if (
    !access ||
    access.mailboxes.kind === "all" ||
    scopedMailboxLists.has(action)
  ) {
    return true;
  }
  const id = mailboxInputSchema.safeParse(input).data?.mailboxId;
  if (typeof id === "string") {
    return filterMcpMailboxes(access, [{ id }]).length > 0;
  }
  const entry = catalog.get(action);
  return (
    entry !== undefined &&
    accountOnlyDomains.has(entry.domain) &&
    action !== "organization.getMailDeliveryMetrics"
  );
};

export const getAccountActionCatalog = (
  access?: McpAccess,
  mailOnly = access?.level === "mail"
) =>
  new Map(
    [...catalog].filter(
      ([action, entry]) =>
        (!mailOnly ||
          mailOnlyActions.has(action) ||
          (access?.features !== undefined &&
            (entry.domain === "calendar" || entry.domain === "mailAgent"))) &&
        permitsMcpAction(access, entry)
    )
  );

export const getAccountActionInput = async (action: string) => {
  const operation =
    accountActions.get(action) ?? (await resolveOrpcAction(action));
  return describeInput(
    action,
    actionInputOverrides.get(action) ?? operation.schema
  );
};

type AccountRunnerOptions = AccountActionApproval & {
  account: { access?: McpAccess; id: string };
  context: OrpcContext | (() => OrpcContext);
  discoveryMailboxProvider?: "gmail" | "managed";
  mailOnly?: boolean;
  webOrigin: string;
};

export const createAccountActionRunner = (
  options: AccountRunnerOptions & {
    deferChange?: (dispatch: () => Promise<ActionResult>) => ActionResult;
  },
  directActions?: ReadonlyMap<string, unknown>
) => {
  const { account, mailOnly, webOrigin } = options;
  const { access } = account;
  const availableActions = getAccountActionCatalog(access, mailOnly);
  const usesAppConfirmation = options.confirmChange !== undefined;
  const toolForPolicy = (policy: ActionPolicy) =>
    usesAppConfirmation && policy !== "read"
      ? "quieter_change"
      : toolsByPolicy[policy];
  return async (
    tool: (typeof toolsByPolicy)[ActionPolicy],
    args: z.infer<typeof changeInputSchema>
  ): Promise<ActionResult> => {
    const entry = availableActions.get(args.action);
    if (entry === undefined) {
      if (directActions?.has(args.action) === true) {
        return errorResult(`Call ${args.action} directly for this action.`);
      }
      return errorResult("Unknown action. Use quieter_find_actions first.");
    }
    if (
      entry.policy !== "mail_change" &&
      toolForPolicy(entry.policy) !== tool
    ) {
      return errorResult(`Use ${toolForPolicy(entry.policy)} for this action.`);
    }
    try {
      const accountAction = accountActions.get(args.action);
      const operation = accountAction ?? (await resolveOrpcAction(args.action));
      const prepared = prepareMailInput(args.action, args.input);
      let { input, preview } = prepared;
      let approvalPayload: unknown = args.input;
      let parsed = parseActionInput(
        actionInputOverrides.get(args.action) ?? operation.schema,
        input
      );
      if (!permitsAccountActionInput(access, args.action, parsed)) {
        return errorResult(
          "This app does not have access to that mailbox or action."
        );
      }
      if (
        access?.permissions.delete === false &&
        (args.action === "mail.applyChanges" ||
          args.action === "mail.updateMessageLabels" ||
          args.action === "mail.updateThreadLabels") &&
        movesMailToSpam(args.action, parsed)
      ) {
        return errorResult(
          "This app does not have permission to delete or mark mail as spam."
        );
      }
      let preparedReview = parsed;
      let context =
        typeof options.context === "function"
          ? options.context()
          : options.context;
      if (
        args.action === "mail.createGmailSenderRule" ||
        args.action === "mail.deleteGmailSenderRule"
      ) {
        const { assertOwnedGmailMailbox } = await import("../mailbox/access");
        const rule = z
          .object({
            action: z.string(),
            mailboxId: z.string(),
            sender: z.string(),
          })
          .parse(parsed);
        const mailbox = await assertOwnedGmailMailbox({
          mailboxId: rule.mailboxId,
          userId: account.id,
        });
        preview = {
          folder: rule.action === "spam" ? "Spam" : "Trash",
          mailbox: mailbox.emailAddress,
          sender: rule.sender,
        };
        preparedReview = preview;
        approvalPayload = { input: parsed, mailbox: mailbox.emailAddress };
      }
      if (entry.domain === "agentInboxes" && entry.policy !== "read") {
        const { previewAgentInboxChange } = await import("./agent-inboxes");
        const details = await previewAgentInboxChange(
          account.id,
          args.action,
          z.record(z.string(), z.unknown()).parse(parsed)
        );
        if (args.action === "agentInboxes.create") {
          input = { ...input, expectedCanSend: details.canSend };
        }
        preview = details;
        preparedReview = details;
        approvalPayload = details;
      }
      if (
        args.action === "mail.deleteManagedRule" ||
        args.action === "mail.reorderManagedRules" ||
        args.action === "mail.setManagedRuleEnabled" ||
        args.action === "mail.updateManagedRule"
      ) {
        const details = await previewManagedRuleChange(
          args.action,
          parsed,
          context
        );
        context = {
          ...context,
          reviewedRuleSetRevision: details.ruleSetRevision,
        };
        preview = details;
        approvalPayload = details;
        preparedReview = details;
      }
      if (
        args.action === "mailAgent.activate" ||
        args.action === "mailAgent.retry"
      ) {
        preview = await previewSavedAutomationChange(
          args.action,
          parsed,
          context
        );
        approvalPayload = preview;
        preparedReview = preview;
        parsed = preview;
      }
      if (args.action === "mail.startManagedRuleBackfill") {
        const scope = backfillScopeSchema.parse(parsed);
        const previewRule = await resolveOrpcAction(
          "mail.previewManagedRuleBackfill"
        );
        const estimate = managedRuleBackfillPreviewSchema.parse(
          await previewRule.run(scope, context)
        );
        const { definition } = estimate;
        input = {
          ...input,
          expectedCount: estimate.count,
          expectedRevision: estimate.revision,
        };
        preview = { ...input, ...estimate };
        approvalPayload = preview;
        parsed = preview;
        if (usesAppConfirmation) {
          preparedReview = {
            ...z
              .record(z.string(), z.unknown())
              .parse(parseActionInput(operation.schema, input)),
            ...estimate,
            definition,
          };
        }
      }
      if (args.action === "mail.unsubscribeFromMessage") {
        const previewUnsubscribe = await resolveOrpcAction(
          "mail.previewUnsubscribe"
        );
        const outbound = z
          .object({
            body: z.string(),
            from: z.string(),
            requestHash: z.string(),
            subject: z.string(),
            to: z.string(),
          })
          .or(
            z.object({
              host: z.string(),
              method: z.literal("POST"),
              requestHash: z.string(),
            })
          )
          .parse(await previewUnsubscribe.run(input, context));
        input = { ...input, expectedRequestHash: outbound.requestHash };
        preview = { ...input, message: outbound };
        approvalPayload = preview;
        if (usesAppConfirmation) {
          preparedReview = {
            ...z
              .record(z.string(), z.unknown())
              .parse(parseActionInput(operation.schema, input)),
            message: outbound,
          };
        }
      }
      const policy =
        entry.policy === "mail_change"
          ? getMailChangePolicy(args.action, parsed)
          : entry.policy;
      if (!permitsMcpAction(access, { ...entry, policy })) {
        return errorResult(
          "This app does not have permission for this change."
        );
      }
      if (toolForPolicy(policy) !== tool) {
        return errorResult(`Use ${toolForPolicy(policy)} for this change.`);
      }
      if (policy !== "read") {
        const approval = await authorizeAccountChange(
          options,
          {
            action: args.action,
            description: entry.description,
            effect: policy,
            payload: approvalPayload,
            preview: usesAppConfirmation
              ? previewPreparedMailInput(args.action, preparedReview)
              : preview,
          },
          args.authorization
        );
        if (approval !== null) {
          return approval;
        }
      }

      const dispatch = async () => {
        if ("handler" in operation) {
          return toResult(await operation.handler(account, input));
        }
        if (args.action === "connectors.startConnection") {
          const { provider } = z.object({ provider: z.string() }).parse(parsed);
          const url = new URL("/", webOrigin);
          const page = new URLSearchParams({ connectorProvider: provider });
          url.searchParams.set("settings", `connectors?${page}`);
          return toResult({
            authorizationUrl: url.href,
            completeInBrowser: true,
          });
        }
        const result = await operation.run(
          args.action === "mail.listThreads" ? parsed : input,
          context
        );
        if (
          args.action === "mail.getComposeSendStatus" &&
          uncertainSendSchema.safeParse(result).success
        ) {
          return toResult({
            message:
              "The send may still complete. Check Sent and call mail.getComposeSendStatus again. If the result stays unknown and the message is absent, retry only the original request with the same mailboxId and sendOperationId.",
            status: "unknown",
          });
        }
        if (args.action === "agentInboxes.provision") {
          const { credentialId } = z
            .object({ credentialId: z.uuid() })
            .parse(result);
          const { organizationId } = z
            .object({ organizationId: z.string() })
            .parse(parsed);
          const url = new URL("/", webOrigin);
          const page = new URLSearchParams({
            agentKeyId: credentialId,
            organizationId,
            organizationView: "agent-inboxes",
          });
          url.searchParams.set("settings", `organization?${page}`);
          return toResult({ credentialId, webUrl: url.href });
        }
        if (args.action === "mail.getAttachment") {
          return toResult(
            await serializeMailAttachment(
              result,
              input,
              webOrigin,
              usesAppConfirmation ? CHAT_INLINE_ATTACHMENT_BYTES : undefined
            )
          );
        }
        return toResult(withMailLinks(args.action, input, result, webOrigin));
      };
      if (policy !== "read" && options.deferChange) {
        return options.deferChange(dispatch);
      }
      return await dispatch();
    } catch (error) {
      if (error instanceof ORPCError && error.status < 500) {
        return errorResult(error.message);
      }
      if (
        error instanceof Error &&
        error.name === "APIError" &&
        "statusCode" in error &&
        typeof error.statusCode === "number" &&
        error.statusCode < 500
      ) {
        return errorResult(error.message);
      }
      reportError(error, {
        boundary: `${usesAppConfirmation ? "chat-account-action" : "mcp"}:${args.action}`,
      });
      if (args.action === "scheduledSends.create") {
        return errorResult(
          "Quieter could not confirm the scheduled send. Check scheduledSends.getByOperation with the same mailboxId and sendOperationId before retrying."
        );
      }
      if (
        args.action === "mail.sendMessage" ||
        args.action === "mail.sendDraft"
      ) {
        return errorResult(
          "Quieter could not confirm the send. Check mail.getComposeSendStatus with the same mailboxId and sendOperationId before retrying."
        );
      }
      return errorResult("Quieter could not complete this action. Try again.");
    }
  };
};

export const registerAccountActionTools = (
  registrar: AccountActionRegistrar,
  options: AccountRunnerOptions
) => {
  const { account, mailOnly } = options;
  const { access } = account;
  const canUseTransactionalTools =
    mailOnly !== true &&
    (access === undefined || access.mailboxes.kind === "all");
  const availableActions = getAccountActionCatalog(access, mailOnly);
  const usesAppConfirmation = options.confirmChange !== undefined;
  const directActions = new Map<
    string,
    {
      action: string;
      description: string;
      domain: string;
      inputSchema: z.ZodObject;
      tool: string;
    }
  >(
    Object.entries(bulkMailTools).map(([tool, config]) => [
      tool,
      {
        action: tool,
        description: config.description,
        domain: "mail",
        inputSchema:
          usesAppConfirmation && tool === "prepare_bulk_mail"
            ? chatBulkMailPrepareSchema
            : config.inputSchema,
        tool,
      },
    ])
  );
  if (canUseTransactionalTools) {
    const transactionalRegistrar: AccountActionRegistrar = {
      registerTool(action, config, handler) {
        registrar.registerTool(action, config, handler);
        const chatTool =
          config.annotations.readOnlyHint === true
            ? "quieter_read"
            : "quieter_preview_change";
        directActions.set(action, {
          action,
          description: config.description,
          domain: "transactional",
          inputSchema: config.inputSchema,
          tool: usesAppConfirmation ? chatTool : action,
        });
      },
    };
    const transactionalAccess = {
      ...(options.confirmChange === undefined
        ? { principal: options.principal }
        : { confirmChange: options.confirmChange }),
      mcpPermissions: access?.permissions,
      userId: account.id,
    };
    if (access?.permissions.send !== false) {
      registerTransactionalMailSendTool(
        transactionalRegistrar,
        transactionalAccess
      );
    }
    registerTransactionalMailDeliveryTools(
      transactionalRegistrar,
      transactionalAccess
    );
  }
  const guide =
    mailOnly === true
      ? { text: mcpMailWorkflowGuide, uri: workflowGuideUri }
      : { text: mcpWorkflowGuide, uri: workflowGuideUri };
  const describeAction = async (action: string) => {
    const direct = directActions.get(action);
    if (direct !== undefined) {
      return {
        ...direct,
        inputSchema: describeInput(action, direct.inputSchema),
      };
    }
    const entry = availableActions.get(action);
    if (entry === undefined) {
      return null;
    }
    return {
      ...entry,
      inputSchema: await getAccountActionInput(action),
      ...(!usesAppConfirmation && entry.policy === "send"
        ? { approval: mcpSendApproval }
        : {}),
      tool:
        usesAppConfirmation && entry.policy !== "read"
          ? "quieter_preview_change"
          : toolsByPolicy[entry.policy],
      ...(!usesAppConfirmation && entry.policy === "mail_change"
        ? { sensitiveTool: "quieter_sensitive_change" }
        : {}),
    };
  };

  registrar.registerTool(
    "quieter_find_actions",
    {
      annotations: { openWorldHint: false, readOnlyHint: true },
      description:
        "Find Quieter actions. Use domain or query to search. Pass action for one input schema or actions for up to 10. Omit all arguments for domains and the workflow guide.",
      inputSchema: searchActionsSchema,
      title: "Find Quieter actions",
    },
    async ({ action, actions: requestedActions, domain, query }) => {
      if (action !== undefined) {
        const description = await describeAction(action);
        return description === null
          ? errorResult(
              "Unknown action. Search the action catalog for its exact name."
            )
          : toResult(description);
      }
      if (requestedActions !== undefined) {
        const names = [...new Set(requestedActions)];
        const descriptions = await Promise.all(names.map(describeAction));
        return toResult({
          actions: descriptions.filter((description) => description !== null),
          unavailable: names.filter((_, index) => descriptions[index] === null),
        });
      }
      if (domain === undefined && !query) {
        return toResult({
          domains: [
            ...new Set(
              [...availableActions.values()].map((entry) => entry.domain)
            ),
            ...(canUseTransactionalTools ? ["transactional"] : []),
          ],
          guide: usesAppConfirmation ? { text: chatWorkflowGuide } : guide,
          startWith: [
            "mail.listMailboxes",
            "mail.listThreads",
            "mail.getThread",
            ...(mailOnly === true ? [] : ["team.list"]),
          ],
          ...(canUseTransactionalTools
            ? {
                transactionalTools: usesAppConfirmation
                  ? "Discover transactional actions by name and use the read or preview tool."
                  : "Use the transactional_* tools for API sends, delivery, and suppressions.",
              }
            : {}),
        });
      }
      const words = actionWords(query ?? "").filter(
        (word) => !searchStopWords.has(word)
      );
      const candidates = [
        ...[...availableActions.values()].map((entry) => ({
          ...entry,
          tool:
            usesAppConfirmation && entry.policy !== "read"
              ? "quieter_preview_change"
              : toolsByPolicy[entry.policy],
        })),
        ...[...directActions.values()].map(
          ({ inputSchema: _schema, ...entry }) => entry
        ),
      ].filter(
        (entry) =>
          domain === undefined ||
          entry.domain.toLowerCase() === domain.toLowerCase()
      );
      const exact = candidates.find(
        (entry) => entry.action.toLowerCase() === query?.toLowerCase()
      );
      if (exact) {
        return toResult({ actions: [await describeAction(exact.action)] });
      }
      const matches = candidates
        .filter((entry) => {
          if (options.discoveryMailboxProvider === "gmail") {
            return !entry.action.includes("ManagedRule");
          }
          return (
            options.discoveryMailboxProvider !== "managed" ||
            !entry.action.includes("GmailSenderRule")
          );
        })
        .map((entry) => {
          const tokens = new Set(
            actionWords(`${entry.action} ${entry.description}`)
          );
          if (entry.domain === "mailAgent") {
            tokens.add("automation").add("ai").add("action");
          } else if (isMailboxRule(entry.action)) {
            tokens.add("automation").add("rule");
          }
          let score = 0;
          for (const word of words) {
            const alias = searchAliases.get(word);
            if (
              tokens.has(word) ||
              (alias !== undefined && tokens.has(alias))
            ) {
              score += 1;
            }
          }
          return { entry, score };
        })
        .filter(({ score }) => words.length === 0 || score > 0)
        .toSorted((left, right) => right.score - left.score);
      const allMatches =
        words.length === 0 ||
        (words.length === 1 &&
          (words[0] === "automations" || words[0] === "automation"));
      const actions = (allMatches ? matches : matches.slice(0, 20)).map(
        ({ entry }) => entry
      );
      return toResult({
        actions,
        hint:
          actions.length === 0
            ? "Try another term or call without filters to see all domains."
            : `For the full input schema, call quieter_find_actions(${JSON.stringify({ action: actions[0]?.action })}).`,
      });
    }
  );

  const run = createAccountActionRunner(options, directActions);
  registrar.registerTool(
    "quieter_read",
    {
      annotations: { readOnlyHint: true },
      description:
        "Run a read action from quieter_find_actions, such as listing mailboxes, searching mail, or reading a conversation.",
      inputSchema: actionInputSchema,
      title: "Read from Quieter",
    },
    async (args) => await run("quieter_read", args)
  );
  registrar.registerTool(
    "quieter_change",
    {
      annotations: { destructiveHint: false, readOnlyHint: false },
      description: usesAppConfirmation
        ? "Run a change from quieter_find_actions, including sends and deletions. The app handles review and confirmation."
        : "Run an ordinary change from quieter_find_actions, such as saving a draft or labeling a message.",
      inputSchema: actionInputSchema,
      title: "Make a change in Quieter",
    },
    async (args) => await run("quieter_change", args)
  );
  if (usesAppConfirmation) {
    return;
  }
  registrar.registerTool(
    "quieter_sensitive_change",
    {
      annotations: { destructiveHint: true, readOnlyHint: false },
      description: `Send mail or run sensitive changes. ${mcpSendApproval}`,
      inputSchema: changeInputSchema,
      title: "Send or delete in Quieter",
    },
    async (args) => await run("quieter_sensitive_change", args)
  );
};
