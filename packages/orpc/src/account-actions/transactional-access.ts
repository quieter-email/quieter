import { ORPCError } from "@orpc/server";
import type { McpAccess } from "@quieter/auth/mcp";
import { reportError } from "@quieter/observability";
import { z } from "zod";

import type { AccountActionApproval, ActionResult } from "./contracts";

export type TransactionalMailAccess = (
  | { organizationId: string }
  | ({
      mcpPermissions?: McpAccess["permissions"];
      userId: string;
    } & AccountActionApproval)
) & {
  reportFailure?: (error: unknown, boundary: string) => void;
};

export const transactionalOrganizationIdSchema = z
  .string()
  .trim()
  .min(1)
  .describe("Explicit ID of the team to operate on.");

export const assertTransactionalTeamAccess = async (input: {
  organizationId: string;
  requireApiKeys: boolean;
  userId: string;
}) => {
  const { assertUserCanManageOrganizationSettings } =
    await import("../mail-domain/service");
  await assertUserCanManageOrganizationSettings(input);

  if (input.requireApiKeys) {
    const { organizationHasBillingFeature } =
      await import("../organization-mail");
    const hasAccess = await organizationHasBillingFeature({
      feature: "organizationApiKeys",
      organizationId: input.organizationId,
    });
    if (!hasAccess) {
      throw new ORPCError("FORBIDDEN", {
        message: "This team's plan does not include transactional API access.",
      });
    }
  }
};

export const transactionalToolError = (message: string): ActionResult => ({
  content: [{ text: message, type: "text" }],
  isError: true,
});

export const runTransactionalTool = async (
  access: TransactionalMailAccess,
  boundary: string,
  failureMessage: string,
  action: () => Promise<ActionResult>
): Promise<ActionResult> => {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ORPCError && error.status < 500) {
      return transactionalToolError(error.message);
    }
    if (
      error instanceof Error &&
      error.name === "OrganizationMailSendError" &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status < 500
    ) {
      return transactionalToolError(error.message);
    }
    if (access.reportFailure === undefined) {
      reportError(error, { boundary });
    } else {
      access.reportFailure(error, boundary);
    }
    return transactionalToolError(failureMessage);
  }
};
