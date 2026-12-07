# Upgrade DKIM for a managed domain

Quieter requests 2048-bit RSA Easy DKIM keys for new managed domains. Each domain publishes three CNAME records that delegate DKIM public key hosting to Amazon SES. To upgrade an older Easy DKIM identity from 1024 bits, change its key length in SES and keep those records in place. SES rotates the keys behind the published selectors. [Amazon SES Easy DKIM](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html)

## Check the active key

Use the SES account and region that serve the managed domain. Start with read-only credentials. Set `ses_region` and `mail_domain` to the region and domain you intend to check.

```bash
aws sesv2 get-email-identity \
  --region "$ses_region" \
  --email-identity "$mail_domain" \
  --query 'DkimAttributes.{Origin:SigningAttributesOrigin,Enabled:SigningEnabled,Status:Status,Current:CurrentSigningKeyLength,Next:NextSigningKeyLength,Selectors:Tokens}'
```

Continue with an `AWS_SES` identity that has `Enabled` set to `true` and `Status` set to `SUCCESS`. Investigate other results before making a change. Replicated Easy DKIM identities inherit the parent identity's settings.

- If `Current` and `Next` are `RSA_2048_BIT`, the identity already uses the target key length.
- If `Current` is `RSA_1024_BIT` and `Next` is `RSA_2048_BIT`, SES already has the upgrade request. Continue to verification.
- If `Current` and `Next` are `RSA_1024_BIT`, request the upgrade.

## Request and verify the upgrade

After production approval, use an authorized operator role for the target account. Recheck the identity first and leave its DKIM CNAME records published.

```bash
aws sesv2 put-email-identity-dkim-signing-attributes \
  --region "$ses_region" \
  --email-identity "$mail_domain" \
  --signing-attributes-origin AWS_SES \
  --signing-attributes NextSigningKeyLength=RSA_2048_BIT
```

Repeat the read-only check after SES rotates the key. Confirm that `Current` and `Next` are both `RSA_2048_BIT`, signing stays enabled, and `Status` is `SUCCESS`. Send a message to a controlled external inbox and confirm the receiving server reports `dkim=pass` for the managed domain. SES limits how often you can change the key length. If the upgrade is pending, check the current status before retrying. [SES key length restrictions](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html#send-email-authentication-dkim-easy-managing-change-key-length)

## Post-quantum signing

Track DKIM2 standardization, recipient verification, and SES signing support before adding a post-quantum signature. RSA-2048 is the current interoperable signing policy. [IETF DKIM Working Group](https://datatracker.ietf.org/wg/dkim/about/)
