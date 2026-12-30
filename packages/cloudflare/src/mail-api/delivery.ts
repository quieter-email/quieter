import { ORPCError } from "@orpc/server";
import { serverEnv } from "@quieter/env/server";
import {
  messageDeliverySchema,
  recipientSuppressionListSchema,
  recipientSuppressionQuerySchema,
  sendOperationSchema,
} from "@quieter/mail/delivery";
import {
  rejectApiCompatibility,
  sendIdempotencyKeySchema,
  stampApiCompatibility,
} from "@quieter/mail/public-api";
import type { MailApiRoute } from "@quieter/mail/public-api";

import { authorizeOrganizationApiKey } from "../public-http/organization-api-auth";
import { reportServerError } from "../public-http/runtime";

const handleMessage = async (organizationId: string, messageId: string) => {
  try {
    const { getOrganizationMailDelivery } =
      await import("@quieter/orpc/organization-mail-delivery");
    const delivery = await getOrganizationMailDelivery({
      organizationId,
      providerMessageId: messageId,
      transactionalOnly: true,
    });
    if (delivery === null) {
      return Response.json(
        { code: "not_found", error: "Message not found." },
        { status: 404 }
      );
    }
    return Response.json(messageDeliverySchema.parse(delivery));
  } catch (error) {
    reportServerError(error, "organization-mail-delivery");
    return Response.json(
      {
        code: "request_failed",
        error: "Could not load message delivery status.",
      },
      { status: 500 }
    );
  }
};

const handleSuppressions = async (organizationId: string, request: Request) => {
  const { searchParams } = new URL(request.url);
  const limit = searchParams.get("limit");
  const query = recipientSuppressionQuerySchema.safeParse({
    cursor: searchParams.get("cursor") ?? undefined,
    limit: limit === null ? undefined : Number(/^\d+$/u.exec(limit)?.[0]),
    recipient: searchParams.get("recipient") ?? undefined,
  });
  if (!query.success) {
    return Response.json(
      {
        code: "invalid_message",
        error:
          "Provide a limit from 1 to 500, a valid recipient address, or a cursor from a previous page.",
      },
      { status: 400 }
    );
  }
  try {
    const { listOrganizationMailRecipientSuppressionPage } =
      await import("@quieter/orpc/organization-mail-delivery");
    const page = await listOrganizationMailRecipientSuppressionPage({
      ...query.data,
      organizationId,
      transactionalSourceOnly: true,
    });
    return Response.json(recipientSuppressionListSchema.parse(page));
  } catch (error) {
    if (error instanceof ORPCError && error.code === "BAD_REQUEST") {
      return Response.json(
        { code: "invalid_message", error: error.message },
        { status: 400 }
      );
    }
    reportServerError(error, "organization-mail-suppressions");
    return Response.json(
      {
        code: "request_failed",
        error: "Could not load recipient suppressions.",
      },
      { status: 500 }
    );
  }
};

const handleSendStatus = async (organizationId: string, request: Request) => {
  const key = sendIdempotencyKeySchema.safeParse(
    request.headers.get("idempotency-key")
  );
  if (!key.success) {
    return Response.json(
      {
        code: "invalid_message",
        error: "Provide the send's Idempotency-Key header.",
      },
      { status: 400 }
    );
  }
  const { getTransactionalSendOperation } =
    await import("@quieter/orpc/organization-mail-delivery");
  const operation = await getTransactionalSendOperation({
    idempotencyKey: key.data,
    organizationId,
  });
  return operation === null
    ? Response.json(
        { code: "not_found", error: "Send operation not found." },
        { status: 404 }
      )
    : Response.json(sendOperationSchema.parse(operation));
};

export const handleDeliveryRequest = async (
  request: Request,
  route: Extract<
    MailApiRoute,
    { kind: "message" | "send-status" | "suppressions" }
  >
): Promise<Response> => {
  const rejected = rejectApiCompatibility(request.headers);
  if (rejected !== null) {
    return rejected;
  }
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return stampApiCompatibility(
      Response.json(
        {
          code: "api_access_inactive",
          error: "Transactional mail API is not enabled on this deployment.",
        },
        { status: 403 }
      )
    );
  }

  const access = await authorizeOrganizationApiKey(request);
  if (access instanceof Response) {
    return stampApiCompatibility(access);
  }
  const { organizationId } = access;

  let response: Response;
  switch (route.kind) {
    case "message": {
      response = await handleMessage(organizationId, route.messageId);
      break;
    }
    case "send-status": {
      response = await handleSendStatus(organizationId, request);
      break;
    }
    case "suppressions": {
      response = await handleSuppressions(organizationId, request);
      break;
    }
    default: {
      const exhaustive: never = route;
      return exhaustive;
    }
  }
  return stampApiCompatibility(response);
};
