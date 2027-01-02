import { createHostedImap } from "./imap";
import { createSelfHostMailAws } from "./self-host-mail-aws";
import { createSelfHostMailWorkers } from "./self-host-mail-workers";
import type { SecretResources } from "./types";

type Input = Omit<
  Parameters<typeof createSelfHostMailWorkers>[0],
  "mailSendResources"
> & {
  secretResources: SecretResources;
};

export const createSelfHostManaged = async (input: Input) => {
  const { config, secretResources, environment } = input;
  const { managed } = config;
  if (!managed) {
    throw new Error("Missing managed mail configuration.");
  }
  const mail = await createSelfHostMailAws({ config, secretResources });
  const webEnvironment = mail.mailEnvironment;
  const workers = createSelfHostMailWorkers({
    ...input,
    environment: { ...environment, ...webEnvironment },
    mailSendResources: mail.mailSendResources,
  });
  const imapHostname = createHostedImap({
    backendOrigin: config.origin,
    hostname: managed.imapDomain,
    secretResources,
    selfHostZoneId: config.zoneId,
  });
  return {
    outputs: {
      ...workers,
      ...(imapHostname && { imapHostname }),
      mailBucket: mail.mailBucket.name,
      mailIngressUrl: mail.mailIngress.url,
      mailOutboundFeedbackDeadLetterQueueUrl:
        mail.mailOutboundFeedbackDeadLetterQueue.url,
      mailReceiptDeadLetterQueueUrl: mail.mailReceiptDeadLetterQueue.url,
      mailReceiptRuleSetName: webEnvironment.MAIL_RECEIPT_RULE_SET_NAME,
      rawMailBucket: managed.bucket,
    },
    webAwsPermissions: mail.webAwsPermissions,
    webEnvironment,
  };
};
