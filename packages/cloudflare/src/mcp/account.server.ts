import type { McpServer } from "@modelcontextprotocol/server";
import { MCP_MAIL_SCOPE } from "@quieter/auth/mcp";
import type { McpAccount } from "@quieter/auth/mcp";
import {
  mcpMailWorkflowGuide,
  mcpWorkflowGuide,
  registerAccountActionTools,
  registerBulkMailTools,
  workflowGuideUri,
} from "@quieter/orpc/account-actions";
import { createOrpcContext } from "@quieter/orpc/context";

import { reportServerError } from "../public-http/runtime";
import { mcpToolRegistrar } from "./tool-registrar";

export const registerAccountTools = (
  server: McpServer,
  options: {
    account: McpAccount;
    principal: string;
    request: Request;
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
    webOrigin: string;
  }
) => {
  const { account, principal, request, scheduleBackgroundTask, webOrigin } =
    options;
  const mailOnly = account.scope === MCP_MAIL_SCOPE;
  const guide = mailOnly ? mcpMailWorkflowGuide : mcpWorkflowGuide;
  server.registerResource(
    "quieter-workflow-guide",
    workflowGuideUri,
    {
      description: "How to work with mail, web links, and approvals.",
      mimeType: "text/markdown",
      title: "Quieter workflow guide",
    },
    (uri) => ({
      contents: [{ mimeType: "text/markdown", text: guide, uri: uri.href }],
    })
  );
  server.registerPrompt(
    "quieter-workflows",
    {
      description: "Load Quieter's workflow, linking, and approval guidance.",
      title: "Quieter workflows",
    },
    () => ({
      messages: [{ content: { text: guide, type: "text" }, role: "user" }],
    })
  );
  const registrar = mcpToolRegistrar(server);
  registerAccountActionTools(registrar, {
    account,
    context: () =>
      createOrpcContext({
        mcpAccess: account.access,
        mcpUser: account,
        req: request,
        scheduleBackgroundTask,
      }),
    mailOnly,
    principal,
    reportFailure: reportServerError,
    webOrigin,
  });
  registerBulkMailTools(registrar, {
    mcpClientId: account.clientId,
    mcpConsentId: account.consentId,
    userId: account.id,
    webOrigin,
  });
};
