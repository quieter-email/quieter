import {
  messageDeliverySchema,
  recipientSuppressionListSchema,
} from "@quieter/mail/delivery";
import {
  rejectApiCompatibility,
  stampApiCompatibility,
} from "@quieter/mail/public-api";
import type { MailApiRoute } from "@quieter/mail/public-api";

import { getOrganizationApiKeyOrganizationId } from "../public-http/organization-api-auth";
import { reportServerError } from "../public-http/runtime";

const handleMessage = async (organizationId: string, messageId: string) => {
  try {
    const { getOrganizationMailDelivery } =
      await import("@quieter/orpc/organization-mail-delivery");
    const delivery = await getOrganizationMailDelivery({
      organizationId,
      providerMessageId: messageId,
    });
    if (delivery === null) {
      return Response.json({ error: "Message not found." }, { status: 404 });
    }
    return Response.json(messageDeliverySchema.parse(delivery));
  } catch (error) {
    reportServerError(error, "organization-mail-delivery");
    return Response.json(
      { error: "Could not load message delivery status." },
      { status: 500 }
    );
  }
};

const handleSuppressions = async (organizationId: string, request: Request) => {
  const limitParameter = new URL(request.url).searchParams.get("limit");
  const requestedLimit =
    limitParameter === null ? undefined : Number(limitParameter);
  const limit =
    requestedLimit !== undefined && Number.isSafeInteger(requestedLimit)
      ? requestedLimit
      : undefined;
  try {
    const { listOrganizationMailRecipientSuppressions } =
      await import("@quieter/orpc/organization-mail-delivery");
    const suppressions = await listOrganizationMailRecipientSuppressions({
      limit,
      organizationId,
    });
    return Response.json(
      recipientSuppressionListSchema.parse({ data: suppressions })
    );
  } catch (error) {
    reportServerError(error, "organization-mail-suppressions");
    return Response.json(
      { error: "Could not load recipient suppressions." },
      { status: 500 }
    );
  }
};

export const handleDeliveryRequest = async (
  request: Request,
  route: Extract<MailApiRoute, { kind: "message" | "suppressions" }>
): Promise<Response> => {
  const rejected = rejectApiCompatibility(request.headers);
  if (rejected !== null) {
    return rejected;
  }

  const organizationId = await getOrganizationApiKeyOrganizationId(request);
  if (organizationId === null) {
    return stampApiCompatibility(
      Response.json({ error: "Unauthorized" }, { status: 401 })
    );
  }

  const response =
    route.kind === "message"
      ? await handleMessage(organizationId, route.messageId)
      : await handleSuppressions(organizationId, request);
  return stampApiCompatibility(response);
};
