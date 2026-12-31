import { readFileSync } from "node:fs";

import { describe, expect, test } from "vite-plus/test";

const mail = readFileSync(
  new URL("../../../infra/mail.ts", import.meta.url),
  "utf8"
);

describe("mail-infra", () => {
  test.each([
    { handler: "receipt", returnsMail: true },
    { handler: "inbound", returnsMail: false },
  ])(
    "$handler has only send permissions and outbound feedback enabled",
    ({ handler, returnsMail }) => {
      const config = mail.split(
        `handler: "packages/aws/src/${handler}.handler"`
      );
      expect(config).toHaveLength(2);
      expect(config[0]?.trimEnd()).toMatch(
        /environment: mailProcessingEnvironment,$/u
      );
      const options = config[1]?.split("timeout:")[0];
      expect(
        options
          ?.replaceAll(/\/\/.*$/gmu, "")
          .split("permissions: [")[1]
          ?.replaceAll(/\s/gu, "")
      ).toMatch(
        returnsMail
          ? /^sendPermission,\{actions:\["ses:SendBounce"\],resources:mailSendResources\},\],$/u
          : /^sendPermission\],$/u
      );
      expect(options).not.toContain("webAwsPermissions");
      expect(mail).toMatch(
        /const sendPermission = \{\s*actions: \["ses:SendEmail", "ses:SendRawEmail"\],\s*resources: mailSendResources,\s*\}/u
      );
      expect(mail).toMatch(
        /const mailProcessingEnvironment = \{[^}]*SES_CONFIGURATION_SET_NAME: outboundConfigurationSetName/u
      );
    }
  );
});
