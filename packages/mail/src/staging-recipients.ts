import { serverEnv } from "@quieter/env/server";

const STAGING_MAIL_DOMAIN = "staging.quieter.email";
const STAGING_MAIL_REGION = "eu-west-1";

// Staging shares an AWS account with production, so it may only manage its own
// domains in its own region.
export const isMailDomainAllowed = (domain: string): boolean =>
  serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" ||
  domain === STAGING_MAIL_DOMAIN ||
  domain.endsWith(`.${STAGING_MAIL_DOMAIN}`);

export const isMailRegionAllowed = (region: string): boolean =>
  serverEnv.QUIETER_DEPLOYMENT_ENV !== "staging" ||
  region === STAGING_MAIL_REGION;
