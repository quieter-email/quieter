import { serverEnv } from "@quieter/env/server";

export const getBillingExternalIdentity = (
  kind: "organization" | "user",
  id: string
) => {
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (environment !== "production") {
    return `${environment}:${kind}:${id}`;
  }
  return kind === "organization" ? `organization:${id}` : id;
};

export const resolvePolarServer = (input: {
  deploymentEnvironment?: typeof serverEnv.QUIETER_DEPLOYMENT_ENV;
  nodeEnvironment: "development" | "production" | "test";
  polarSandbox?: boolean;
}) => {
  if (input.deploymentEnvironment === "production") {
    return "production";
  }
  if (input.deploymentEnvironment === "staging") {
    return "sandbox";
  }
  if (input.polarSandbox !== undefined) {
    return input.polarSandbox ? "sandbox" : "production";
  }
  return input.nodeEnvironment === "production" ? "production" : "sandbox";
};

export const getPolarServer = () =>
  resolvePolarServer({
    deploymentEnvironment: serverEnv.QUIETER_DEPLOYMENT_ENV,
    nodeEnvironment: serverEnv.NODE_ENV,
    polarSandbox: serverEnv.POLAR_SANDBOX,
  });

/** Polar API request scope; omit when the access token is already organization-scoped. */
export const getPolarApiOrganizationId = (): string | undefined =>
  serverEnv.POLAR_ACCESS_TOKEN?.startsWith("polar_oat_") === true
    ? undefined
    : serverEnv.POLAR_ORGANIZATION_ID;
