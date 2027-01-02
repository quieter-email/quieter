import { serverEnv } from "@quieter/env/server";
import { z } from "zod";

export const BILLING_METADATA_INSTALLATION = "quieterInstallation";
export const BILLING_METADATA_POLAR_SERVER = "quieterPolarServer";

export type PolarServerEnvironment = "production" | "sandbox";

export type PolarRuntimeConfig =
  | {
      enabled: false;
      kind: "self-host-disabled";
      reason: string;
    }
  | {
      enabled: true;
      environment: PolarServerEnvironment;
      installation: string;
      kind: "self-host-business";
      organizationId: string;
      products: {
        creditsId: string;
        managedId: string;
        proId: string;
      };
    }
  | {
      enabled: true;
      environment: PolarServerEnvironment;
      kind: "hosted";
      organizationId: string | undefined;
    };

type PolarRuntimeEnvInput = Pick<
  typeof serverEnv,
  | "NODE_ENV"
  | "POLAR_ORGANIZATION_ID"
  | "POLAR_PRODUCT_CREDITS_ID"
  | "POLAR_PRODUCT_MANAGED_ID"
  | "POLAR_PRODUCT_PRO_ID"
  | "POLAR_SANDBOX"
  | "QUIETER_DEPLOYMENT_ENV"
  | "QUIETER_SELF_HOSTED"
  | "QUIETER_SELF_HOST_BUSINESS"
  | "QUIETER_SELF_HOST_INSTALLATION"
>;

const INSTALLATION_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,62}$/iu;
const polarUuidSchema = z.uuid();

export const isPolarBillingDisabled = (
  env: Pick<
    PolarRuntimeEnvInput,
    "QUIETER_SELF_HOSTED" | "QUIETER_SELF_HOST_BUSINESS"
  > = serverEnv
): boolean =>
  env.QUIETER_SELF_HOSTED === true && env.QUIETER_SELF_HOST_BUSINESS !== true;

export const getBillingExternalIdentity = (
  kind: "organization" | "user",
  id: string
) => {
  const environment = serverEnv.QUIETER_DEPLOYMENT_ENV;
  if (serverEnv.QUIETER_SELF_HOSTED === true) {
    const installation =
      serverEnv.QUIETER_SELF_HOST_INSTALLATION?.trim() || "unconfigured";
    let polarMode = "unconfigured";
    if (serverEnv.POLAR_SANDBOX === true) {
      polarMode = "sandbox";
    } else if (serverEnv.POLAR_SANDBOX === false) {
      polarMode = "production";
    }
    const environmentSegment =
      environment === "production" ? "" : `${environment}:`;
    return `self-host:${installation}:${environmentSegment}${polarMode}:${kind}:${id}`;
  }
  if (environment !== "production") {
    return `${environment}:${kind}:${id}`;
  }
  return kind === "organization" ? `organization:${id}` : id;
};

export const resolvePolarServer = (input: {
  deploymentEnvironment?: typeof serverEnv.QUIETER_DEPLOYMENT_ENV;
  nodeEnvironment: "development" | "production" | "test";
  polarSandbox?: boolean;
  selfHostBusiness?: boolean;
  selfHosted?: boolean;
}): PolarServerEnvironment => {
  if (input.selfHosted !== true && input.selfHostBusiness === true) {
    throw new Error(
      "QUIETER_SELF_HOST_BUSINESS requires QUIETER_SELF_HOSTED=true."
    );
  }
  if (input.selfHosted === true) {
    if (input.selfHostBusiness !== true) {
      throw new Error(
        "Polar billing is disabled on private self-hosted installations."
      );
    }
    if (typeof input.polarSandbox !== "boolean") {
      throw new TypeError(
        "Self-hosted business billing requires an explicit POLAR_SANDBOX boolean."
      );
    }
    if (input.deploymentEnvironment === "local" && !input.polarSandbox) {
      throw new Error("Local billing requires the Polar sandbox.");
    }
    if (input.deploymentEnvironment === "staging" && !input.polarSandbox) {
      throw new Error("Staging billing requires the Polar sandbox.");
    }
    return input.polarSandbox ? "sandbox" : "production";
  }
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
    selfHostBusiness: serverEnv.QUIETER_SELF_HOST_BUSINESS,
    selfHosted: serverEnv.QUIETER_SELF_HOSTED,
  });

export const getPolarRuntimeConfig = (
  env: PolarRuntimeEnvInput = serverEnv
): PolarRuntimeConfig => {
  if (
    env.QUIETER_SELF_HOSTED !== true &&
    env.QUIETER_SELF_HOST_BUSINESS === true
  ) {
    throw new Error(
      "QUIETER_SELF_HOST_BUSINESS requires QUIETER_SELF_HOSTED=true."
    );
  }
  if (
    env.QUIETER_SELF_HOSTED === true &&
    env.QUIETER_SELF_HOST_BUSINESS !== true
  ) {
    return {
      enabled: false,
      kind: "self-host-disabled",
      reason: "Polar billing is disabled on private self-hosted installations.",
    };
  }
  const environment = resolvePolarServer({
    deploymentEnvironment: env.QUIETER_DEPLOYMENT_ENV,
    nodeEnvironment: env.NODE_ENV,
    polarSandbox: env.POLAR_SANDBOX,
    selfHostBusiness: env.QUIETER_SELF_HOST_BUSINESS,
    selfHosted: env.QUIETER_SELF_HOSTED,
  });
  if (env.QUIETER_SELF_HOSTED === true) {
    const installation = env.QUIETER_SELF_HOST_INSTALLATION?.trim() ?? "";
    if (!INSTALLATION_ID_PATTERN.test(installation)) {
      throw new Error(
        "Self-hosted business billing requires a valid QUIETER_SELF_HOST_INSTALLATION."
      );
    }
    const organizationId = polarUuidSchema.safeParse(env.POLAR_ORGANIZATION_ID);
    const managedId = polarUuidSchema.safeParse(env.POLAR_PRODUCT_MANAGED_ID);
    const proId = polarUuidSchema.safeParse(env.POLAR_PRODUCT_PRO_ID);
    const creditsId = polarUuidSchema.safeParse(env.POLAR_PRODUCT_CREDITS_ID);
    if (
      !organizationId.success ||
      !managedId.success ||
      !proId.success ||
      !creditsId.success
    ) {
      throw new Error(
        "Self-hosted business billing requires valid Polar organization and product UUIDs."
      );
    }
    if (
      new Set([organizationId.data, managedId.data, proId.data, creditsId.data])
        .size !== 4
    ) {
      throw new Error(
        "Self-hosted business billing requires distinct Polar organization, Managed, Pro, and credits IDs."
      );
    }
    return {
      enabled: true,
      environment,
      installation,
      kind: "self-host-business",
      organizationId: organizationId.data,
      products: {
        creditsId: creditsId.data,
        managedId: managedId.data,
        proId: proId.data,
      },
    };
  }
  return {
    enabled: true,
    environment,
    kind: "hosted",
    organizationId: env.POLAR_ORGANIZATION_ID,
  };
};

export const getBillingScopeMetadata = (): Record<string, string> => {
  const config = getPolarRuntimeConfig();
  if (!config.enabled) {
    throw new Error(config.reason);
  }
  if (config.kind === "self-host-business") {
    return {
      [BILLING_METADATA_INSTALLATION]: config.installation,
      [BILLING_METADATA_POLAR_SERVER]: config.environment,
      quieterEnvironment: serverEnv.QUIETER_DEPLOYMENT_ENV,
    };
  }
  return {
    quieterEnvironment: serverEnv.QUIETER_DEPLOYMENT_ENV,
  };
};

export const matchesBillingScopeMetadata = (
  metadata: Record<string, unknown>,
  config: Extract<PolarRuntimeConfig, { enabled: true }>
): boolean => {
  const environment = metadata.quieterEnvironment;
  if ((environment ?? "production") !== serverEnv.QUIETER_DEPLOYMENT_ENV) {
    return false;
  }
  const installation = metadata[BILLING_METADATA_INSTALLATION];
  const polarServer = metadata[BILLING_METADATA_POLAR_SERVER];
  if (config.kind === "hosted") {
    return installation === undefined && polarServer === undefined;
  }
  return (
    installation === config.installation && polarServer === config.environment
  );
};

/** Polar API request scope; omit when the access token is already organization-scoped. */
export const getPolarApiOrganizationId = (): string | undefined => {
  if (isPolarBillingDisabled()) {
    return undefined;
  }
  return serverEnv.POLAR_ACCESS_TOKEN?.startsWith("polar_oat_") === true
    ? undefined
    : serverEnv.POLAR_ORGANIZATION_ID;
};
