import { withDocumentSecurityHeaders } from "@quieter/env/http";
import { serverEnv } from "@quieter/env/server";

export const withSecurityHeaders = (response: Response) =>
  withDocumentSecurityHeaders(
    response,
    serverEnv.QUIETER_DEPLOYMENT_ENV === "local"
      ? serverEnv.MAIL_UPDATES_URL
      : undefined
  );
