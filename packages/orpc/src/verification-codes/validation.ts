import type { AutomationMailMessage } from "@quieter/ai/classify-gmail-message";
import type { VerificationCodeCandidate } from "@quieter/ai/extract-verification-code";
import { compile } from "html-to-text";

const DEFAULT_VALIDITY_MS = 30 * 60_000;
const MAX_VALIDITY_MS = 2 * 60 * 60_000;
const MAX_MESSAGE_AGE_MS = 2 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const MAX_EXTRACTION_BODY_LENGTH = 12_000;
const AUTHENTICATION_CODE =
  /\b(?:(?:verifi(?:cation|y)|security|(?:log|sign)[ -]?in|authentication|access|password reset|one[ -]time|2fa|mfa|2[ -]step)\s+(?:code|pin)\b|(?:otp|passcode|one[ -]time password)\b)|(?:code de (?:vérification|connexion|sécurité)|código de (?:verificación|acceso|seguridad|confirmación)|código de (?:verificação|segurança)|bestätigungscode|sicherheitscode|anmeldecode|verifizierungscode|認証コード|確認コード|验证码|驗證碼|인증\s*코드)/iu;
const CODE_INSTRUCTION =
  /\b(?:(?:enter|use|copy) (?:this|the following|your) code|(?:your|this) code (?:is|expires))\b/iu;
const AUTHENTICATION_CONTEXT =
  /\b(?:verif(?:y|ication)|authenticat(?:e|ion)|(?:log|sign)[ -]?in|confirm (?:your|the) (?:account|email|identity)|do not share|don't share|expires? in \d{1,2} minutes?)\b/iu;
const CODE_TOKEN =
  /(?<![\p{L}\p{N}-])(?:\p{Nd}(?:[\p{Zs}\t-]?\p{Nd}){3,11}|[A-Z]{4,12}|(?=[\p{L}\p{N}-]{4,12}(?![\p{L}\p{N}-]))[\p{L}\p{N}-]*\p{Nd}[\p{L}\p{N}-]*)(?![\p{L}\p{N}-])/u;
const htmlToVisibleText = compile({
  selectors: [
    { format: "inline", selector: "a" },
    { format: "skip", selector: "img" },
    { format: "skip", selector: "script" },
    { format: "skip", selector: "style" },
    { format: "skip", selector: "[hidden]" },
    { format: "skip", selector: "[aria-hidden=true]" },
    { format: "skip", selector: '[style*="display:none"i]' },
    { format: "skip", selector: '[style*="display: none"i]' },
  ],
  wordwrap: false,
});

export const shouldInspectIncomingVerificationCode = (
  message: AutomationMailMessage,
  now: Date
) => {
  if (
    message.labelIds?.some((label) =>
      ["SENT", "DRAFT", "SPAM", "TRASH"].includes(label.toUpperCase())
    ) === true
  ) {
    return false;
  }
  const internalDate = Number(message.internalDate);
  const receivedAt =
    Number.isFinite(internalDate) && internalDate > 0
      ? internalDate
      : Date.parse(message.date ?? "");
  return (
    Number.isFinite(receivedAt) &&
    receivedAt >= now.getTime() - MAX_MESSAGE_AGE_MS &&
    receivedAt <= now.getTime() + MAX_CLOCK_SKEW_MS
  );
};

export const isVerificationCodeExtractionRelevant = (
  message: AutomationMailMessage
) => {
  const body =
    message.bodyText?.slice(0, MAX_EXTRACTION_BODY_LENGTH) ??
    (message.bodyHtml
      ? htmlToVisibleText(message.bodyHtml.slice(0, MAX_EXTRACTION_BODY_LENGTH))
      : "");
  const text = [message.subject, message.snippet, body]
    .join("\n")
    .normalize("NFKC")
    .replaceAll(/https?:\/\/\S+/giu, " ");
  return (
    (AUTHENTICATION_CODE.test(text) ||
      (CODE_INSTRUCTION.test(text) && AUTHENTICATION_CONTEXT.test(text))) &&
    CODE_TOKEN.test(text)
  );
};

export const getVerificationCodeExpiry = (
  message: AutomationMailMessage,
  now: Date,
  expiresInSeconds?: number | null
): Date => {
  const internalDate = Number(message.internalDate);
  const receivedAt =
    Number.isFinite(internalDate) && internalDate > 0
      ? internalDate
      : Date.parse(message.date ?? "");
  const validityMs = Math.min(
    (expiresInSeconds ?? DEFAULT_VALIDITY_MS / 1000) * 1000,
    MAX_VALIDITY_MS
  );
  const expiresAt = new Date(
    (Number.isFinite(receivedAt)
      ? Math.min(receivedAt, now.getTime())
      : now.getTime()) + validityMs
  );
  return expiresAt;
};

export const validateVerificationCodeCandidate = ({
  candidate,
  message,
  now,
}: {
  candidate: VerificationCodeCandidate;
  message: AutomationMailMessage;
  now: Date;
}) => {
  const extractedCode = candidate.code?.trim() ?? "";
  if (!/^[\p{L}\p{N}\p{Z}\s-]+$/u.test(extractedCode)) {
    return null;
  }
  const code = extractedCode.replaceAll(/[\p{Z}\s]/gu, "");
  if (!/^[\p{L}\p{N}-]{4,12}$/u.test(code)) {
    return null;
  }
  const evidence = [
    message.subject,
    message.snippet,
    message.bodyText,
    message.bodyHtml ? htmlToVisibleText(message.bodyHtml) : undefined,
  ]
    .filter((part): part is string => typeof part === "string")
    .join("\n");
  // Codes contain only letters, numbers, and hyphens after validation.
  // oxlint-disable-next-line typescript/no-misused-spread
  const escapedCode = [...code]
    .map((character) => character.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"))
    .join("[\\p{Z}\\t]*");
  if (
    !new RegExp(
      `(?<![\\p{L}\\p{N}])${escapedCode}(?![\\p{L}\\p{N}])`,
      "u"
    ).test(evidence)
  ) {
    return null;
  }

  return {
    code,
    expiresAt: getVerificationCodeExpiry(
      message,
      now,
      candidate.expiresInSeconds
    ),
    service: candidate.service?.trim().slice(0, 80) || null,
  };
};
