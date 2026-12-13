import {
  LimitedJsonRequestError,
  readLimitedJsonRequest,
} from "@quieter/env/http";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";

import { agentInboxOperations } from "./agent-inbox-operations";
import { withAgentInboxAccess } from "./agent-inboxes";

export const handleAgentInboxRequest = async (
  request: Request,
  action: string
): Promise<Response> => {
  const bearer = /^Bearer +(?<key>\S+)$/iu.exec(
    request.headers.get("authorization")?.trim() ?? ""
  )?.groups?.key;
  return await withAgentInboxAccess(request, bearer, async (actor, execute) => {
    const operation = agentInboxOperations.find(
      (item) => item.action === action
    );
    if (!operation) {
      return Response.json(
        { code: "not_found", error: "Unknown inbox action." },
        { status: 404 }
      );
    }
    let input: unknown;
    try {
      input = await readLimitedJsonRequest(request, MAX_SEND_PAYLOAD_BYTES);
    } catch (error) {
      if (!(error instanceof LimitedJsonRequestError)) {
        throw error;
      }
      return Response.json(
        error.status === 413
          ? { code: "payload_too_large", error: "Request body is too large." }
          : { code: "invalid_message", error: "Provide a JSON request body." },
        { status: error.status }
      );
    }
    const result = await execute(actor, operation.action, input);
    return Response.json(operation.outputSchema.parse(result));
  });
};
