export const { stage } = $app;
export const production = stage === "production";
export const staging = stage === "staging";
export const hosted = production || staging;
/** Staging uses its own delegated zone in a separate Cloudflare account. */
export const hostedZone = staging ? "staging.quieter.email" : "quieter.email";
const hostPrefix = hosted ? "" : `${stage}-`;
export const mailDispatchDomain = `${hostPrefix}dispatch.${hostedZone}`;
export const mailUpdatesDomain = `${hostPrefix}updates.${hostedZone}`;

export const getEnvironmentValue = (name: string, fallback: string) => {
  const value = process.env[name];
  return value === undefined || value === "" ? fallback : value;
};

const resolveDeployment = () => {
  if (production) {
    return {
      environment: "production",
      origin: "https://quieter.email",
    } as const;
  }
  if (staging) {
    return {
      environment: "staging",
      origin: `https://${hostedZone}`,
    } as const;
  }
  return {
    environment: "local",
    origin: getEnvironmentValue("BETTER_AUTH_URL", "http://localhost:3000"),
  } as const;
};

export const { environment: deploymentEnvironment, origin: appOrigin } =
  resolveDeployment();

export const sentryEnvironment = staging
  ? stage
  : getEnvironmentValue("SENTRY_ENVIRONMENT", stage);
