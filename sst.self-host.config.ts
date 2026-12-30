// oxlint-disable-next-line typescript-eslint/triple-slash-reference
/// <reference path="./.sst/platform/config.d.ts" />

export default $config({
  app(input) {
    if (!/^operator-[1-9]\d{0,17}$/u.test(input.stage)) {
      throw new Error("Self-hosting requires a dedicated operator stage.");
    }
    const managed =
      process.env.SELF_HOST_PROFILE === "managed" ||
      process.env.SELF_HOST_PROFILE === "business";
    const accountId = process.env.SELF_HOST_AWS_ACCOUNT_ID ?? "";
    const region = process.env.SELF_HOST_AWS_REGION;
    if (managed && (!/^\d{12}$/u.test(accountId) || !region)) {
      throw new Error(
        "Managed mail requires the operator AWS account and region."
      );
    }
    return {
      home: "cloudflare",
      name: "quieter-self-host",
      protect: true,
      providers: {
        cloudflare: "6.15.0",
        ...(managed && { aws: { allowedAccountIds: [accountId], region } }),
      },
      removal: "retain",
      state: { compress: true, retention: 30 },
    };
  },
  async run() {
    const { createSelfHostDeployment } = await import("@quieter/env/self-host");
    const config = createSelfHostDeployment();
    if ($dev || $app.stage !== config.prefix || config.action !== "deploy") {
      throw new Error("Use the protected self-host release workflow.");
    }
    if (config.managed) {
      $transform(sst.aws.Function, (args) => {
        args.nodejs = {
          esbuild: { external: ["@tanstack/react-start/server"] },
        };
      });
    }
    const { createSelfHostInfrastructure } = await import("./infra/self-host");
    return await createSelfHostInfrastructure(config);
  },
});
