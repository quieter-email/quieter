import {
  LimitedJsonRequestError,
  readLimitedJsonRequest,
} from "@quieter/env/http";
import {
  rejectApiCompatibility,
  stampApiCompatibility,
} from "@quieter/mail/public-api";
import { MAX_SEND_PAYLOAD_BYTES } from "@quieter/mail/send";
import { z } from "zod";

import { getOrganizationApiKeyOrganizationId } from "../public-http/organization-api-auth";
import { reportServerError } from "../public-http/runtime";

const mergeIdempotencyHeader = (json: unknown, headers: Headers) => {
  const idempotencyKey = headers.get("idempotency-key")?.trim();

  if (
    idempotencyKey === null ||
    idempotencyKey === undefined ||
    idempotencyKey === "" ||
    json === null ||
    json === undefined ||
    typeof json !== "object" ||
    Array.isArray(json) ||
    "idempotencyKey" in json
  ) {
    return json;
  }

  return {
    ...json,
    idempotencyKey,
  };
};

const handleSend = async (request: Request): Promise<Response> => {
  const organizationId = await getOrganizationApiKeyOrganizationId(request, {
    checkBilling: false,
  });
  if (organizationId === null) {
    return Response.json(
      { code: "invalid_credential", error: "Unauthorized" },
      { status: 401 }
    );
  }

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
        error:
          error.status === 413
            ? "Message payload is too large."
            : "Could not parse the json message payload.",
      },
      { status: error.status }
    );
  }

  const parsedMessage = organizationMail.sendMessageInputSchema.safeParse(
    mergeIdempotencyHeader(json, request.headers)
  );

  if (!parsedMessage.success) {
    return Response.json(
      {
        error: "Invalid message payload",
        issues: z.treeifyError(parsedMessage.error),
      },
      { status: 400 }
    );
  }

  try {
    const result = await organizationMail.sendOrganizationMailMessage({
      message: parsedMessage.data,
      organizationId,
    });

    return Response.json(result, {
      status: result.idempotent === true ? 200 : 201,
    });
  } catch (error) {
    if (error instanceof organizationMail.OrganizationMailSendError) {
      return Response.json(
        { code: error.reason, error: error.message },
        { status: error.status }
      );
    }

    reportServerError(error, "organization-mail-send");
    return Response.json(
      { error: "Could not send the mail message." },
      { status: 500 }
    );
  }
};

export const handleSendRequest = async (request: Request): Promise<Response> =>
  rejectApiCompatibility(request.headers) ??
  stampApiCompatibility(await handleSend(request));
