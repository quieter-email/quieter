import { clientEnv, selfHosted } from "@quieter/app/env";
import { DOCS_ORIGIN } from "@quieter/env/public";

const apiOrigin = clientEnv.VITE_QUIETER_MAIL_API_ORIGIN;

export const consoleDocsUrl = selfHosted
  ? apiOrigin && new URL("/openapi.json", apiOrigin).href
  : DOCS_ORIGIN;

export const sendDocsUrl = selfHosted ? consoleDocsUrl : `${DOCS_ORIGIN}/send`;
