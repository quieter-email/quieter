import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

type GmailCredentialEncryptionKeys = {
  tokenBinding?: Buffer;
  currentKey?: string;
  legacyKey: string;
};

const deriveEncryptionKey = (secret: string) =>
  createHash("sha256").update(secret).digest();

export const encryptGmailCredentialSecret = (
  value: string,
  keys: GmailCredentialEncryptionKeys
) => {
  if (keys.tokenBinding && !keys.currentKey) {
    throw new Error(
      "Bound Gmail credentials require the current encryption key."
    );
  }
  const unboundVersion = keys.currentKey ? "v2" : "v1";
  const version = keys.tokenBinding ? "v3" : unboundVersion;
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    deriveEncryptionKey(keys.currentKey ?? keys.legacyKey),
    iv
  );
  if (keys.tokenBinding) {
    cipher.setAAD(keys.tokenBinding);
  }
  const encrypted = Buffer.concat([
    cipher.update(value, "utf-8"),
    cipher.final(),
  ]);

  return [
    version,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
};

export const decryptGmailCredentialSecret = (
  value: string,
  keys: GmailCredentialEncryptionKeys
) => {
  const parts = value.split(".");
  const [version, iv, tag, encrypted] = parts;
  if (
    parts.length !== 4 ||
    (keys.tokenBinding
      ? version !== "v3"
      : version !== "v1" && version !== "v2") ||
    !iv ||
    !tag ||
    !encrypted
  ) {
    throw new Error("Stored Gmail credential is invalid.");
  }

  const secret = version === "v1" ? keys.legacyKey : keys.currentKey;
  if (!secret) {
    throw new Error("Current Gmail credential encryption key is missing.");
  }

  const decipher = createDecipheriv(
    "aes-256-gcm",
    deriveEncryptionKey(secret),
    Buffer.from(iv, "base64url")
  );
  if (keys.tokenBinding) {
    decipher.setAAD(keys.tokenBinding);
  }
  decipher.setAuthTag(Buffer.from(tag, "base64url"));

  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "base64url")),
    decipher.final(),
  ]).toString("utf-8");
};
