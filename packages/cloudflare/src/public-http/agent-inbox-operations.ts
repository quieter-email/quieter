import {
  agentInboxInputs,
  agentInboxOutputs,
} from "@quieter/mail/agent-inboxes";
import type { AgentInboxAction } from "@quieter/mail/agent-inboxes";
import { z } from "zod";

const descriptions: Record<AgentInboxAction, string> = {
  attachment: "Download an attachment from a message in this inbox.",
  create:
    "Create an inbox. Omit domain for a generated address or choose an authorized team domain. Custom addresses stay reserved for the domain claim even after deletion. Omit expiresIn for a permanent inbox, or specify 1h to 720h or 1d to 30d. Reuse the operationId UUID on retries.",
  list: "List inboxes assigned to this agent key.",
  retire: "Retire this inbox, stopping delivery and agent access.",
  search:
    "Search messages in this inbox. Pass the next page token to continue.",
  send: "Send an email from this inbox. Include replyToMessageId to reply. Retry with the same operationId UUID within seven days. Later retries can send twice. Only send to recipients authorized by the user or workflow.",
  subscribe:
    "Subscribe an authorized HTTPS webhook to new messages in this inbox.",
  thread:
    "Read a conversation oldest first. Pass nextPageToken as pageToken to continue, or specify messageId for one message. A body over 2 MiB is omitted and marked bodyOmitted.",
  unsubscribe: "Remove the webhook subscription for this inbox.",
  update:
    "Extend this inbox's lifetime from now with expiresIn, or set it to null to make the inbox permanent.",
};

export const agentInboxOperations = z
  .object(agentInboxInputs)
  .keyof()
  .options.map((action) => ({
    action,
    description: descriptions[action],
    inputSchema: agentInboxInputs[action],
    name: `agent_inboxes_${action}`,
    outputSchema: agentInboxOutputs[action],
  }));
