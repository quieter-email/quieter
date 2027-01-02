const STANDARD_WEBHOOK_SECRET_PREFIX = "whsec_";
const MIN_WEBHOOK_SECRET_BYTES = 16;

export const isPolarOrganizationAccessToken = (token: string): boolean =>
  token.startsWith("polar_oat_") && /^\S+$/u.test(token) && token.length > 10;

export const isValidStandardWebhookSecret = (secret: string): boolean => {
  if (!secret.startsWith(STANDARD_WEBHOOK_SECRET_PREFIX)) {
    return false;
  }
  const encoded = secret.slice(STANDARD_WEBHOOK_SECRET_PREFIX.length);
  if (
    encoded.length === 0 ||
    encoded.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)
  ) {
    return false;
  }
  const decoded = Buffer.from(encoded, "base64");
  return (
    decoded.byteLength >= MIN_WEBHOOK_SECRET_BYTES &&
    decoded.toString("base64") === encoded
  );
};
