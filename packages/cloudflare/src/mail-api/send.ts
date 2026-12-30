import {
  LimitedJsonRequestError,
  readLimitedJsonRequest,
} from "@quieter/env/http";
import { serverEnv } from "@quieter/env/server";
import {
  rejectApiCompatibility,
  sendIdempotencyKeySchema,
  stampApiCompatibility,
} from "@quieter/mail/public-api";
import {
  MAX_SEND_PAYLOAD_BYTES,
  sendMessageInputSchema,
} from "@quieter/mail/send";
import { z } from "zod";

import { authorizeOrganizationApiKey } from "../public-http/organization-api-auth";
import { reportServerError } from "../public-http/runtime";

const handleSend = async (request: Request): Promise<Response> => {
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    return Response.json(
      {
        code: "api_access_inactive",
        error: "Transactional mail API is not enabled on this deployment.",
      },
      { status: 403 }
    );
  }
  const access = await authorizeOrganizationApiKey(request, {
    checkBilling: false,
  });
  if (access instanceof Response) {
    return access;
  }
  const { organizationId } = access;

  const organizationMail = await import("@quieter/orpc/organization-mail");

  let json: unknown;
  try {
    json = await readLimitedJsonRequest(request, MAX_SEND_PAYLOAD_BYTES);
  } catch (error) {
    if (!(error instanceof LimitedJsonRequestError)) {
      throw error;
    }
    return Response.json(
      {
        code: error.status === 413 ? "payload_too_large" : "invalid_message",
        error:
          error.status === 413
            ? "Message payload is too large."
            : "Could not parse the json message payload.",
      },
      { status: error.status }
    );
  }

  const parsedMessage = sendMessageInputSchema.safeParse(json);

  if (!parsedMessage.success) {
    return Response.json(
      {
        code: "invalid_message",
        error: "Invalid message payload",
        issues: z.treeifyError(parsedMessage.error),
      },
      { status: 400 }
    );
  }

  const header = request.headers.get("idempotency-key");
  if (header !== null) {
    const key = sendIdempotencyKeySchema.safeParse(header);
    if (
      !key.success ||
      (parsedMessage.data.idempotencyKey !== undefined &&
        parsedMessage.data.idempotencyKey !== key.data)
    ) {
      return Response.json(
        {
          code: "invalid_message",
          error:
            "Provide a valid Idempotency-Key header matching the body key when both are supplied.",
        },
        { status: 400 }
      );
    }
    parsedMessage.data.idempotencyKey = key.data;
  }
  const idempotencyKey =
    parsedMessage.data.idempotencyKey ?? crypto.randomUUID();

  try {
    const result = await organizationMail.sendOrganizationMailMessage({
      message: { ...parsedMessage.data, idempotencyKey },
      organizationId,
    });

    return Response.json(result, {
      status: result.idempotent === true ? 200 : 201,
    });
  } catch (error) {
    if (error instanceof organizationMail.OrganizationMailSendError) {
      return Response.json(
        {
          code: error.code ?? "request_failed",
          error: error.message,
          idempotencyKey,
          recipient: error.recipient,
        },
        { status: error.status }
      );
    }

    reportServerError(error, "organization-mail-send");
    return Response.json(
      {
        code: "request_failed",
        error: "Could not send the mail message.",
        idempotencyKey,
      },
      { status: 500 }
    );
  }
};

export const handleSendRequest = async (request: Request): Promise<Response> =>
  rejectApiCompatibility(request.headers) ??
  stampApiCompatibility(await handleSend(request));
