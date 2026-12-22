// oxlint-disable-next-line typescript-eslint/triple-slash-reference
/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    const hosted = input.stage === "production" || input.stage === "staging";
    const stagingAccountId = process.env.QUIETER_STAGING_AWS_ACCOUNT_ID;
    if (
      input.stage === "staging" &&
      (!stagingAccountId ||
        stagingAccountId === process.env.QUIETER_PRODUCTION_AWS_ACCOUNT_ID)
    ) {
      throw new Error(
        "Staging requires QUIETER_STAGING_AWS_ACCOUNT_ID for an account separate from production."
      );
    }
    return {
      home: "aws",
      name: "quieter",
      providers: {
        ...(input.stage === "production"
          ? { aws: { region: "eu-central-1" } }
          : {}),
        ...(input.stage === "staging"
          ? {
              aws: {
                allowedAccountIds: [stagingAccountId],
                region: "eu-central-1",
              },
            }
          : {}),
        cloudflare: "6.15.0",
      },
      protect: hosted,
      removal: input.stage === "production" ? "retain" : "remove",
      state: {
        compress: true,
        retention: 30,
      },
    };
  },
  async run() {
    if (!$dev && $app.stage !== "production" && $app.stage !== "staging") {
      throw new Error(
        "Only the production and staging stages can be deployed. Use sst.local.config.ts for development."
      );
    }
    $transform(sst.aws.Function, (args) => {
      args.nodejs ??= {};
      args.nodejs.esbuild ??= {};
      args.nodejs.esbuild.external ??= [];
      args.nodejs.esbuild.external.push("@tanstack/react-start/server");
    });

    const { createInfrastructure } = await import("./infra/app");
    const { createSecretInfrastructure } = await import("./infra/secrets");
    const { createSstConfigEnv } = await import("@quieter/env/sst");
    const { deploymentEnvironment } = await import("./infra/stage");
    const env = createSstConfigEnv({ environment: deploymentEnvironment });
    const secrets = createSecretInfrastructure(env);
    return createInfrastructure(secrets);
  },
});
