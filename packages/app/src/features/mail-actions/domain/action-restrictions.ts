import type { QuickActionRestrictions } from "@quieter/orpc/mail-agent/contracts";

export type ActionRestrictions = QuickActionRestrictions;

export const ALL_MAIL_RESTRICTIONS: ActionRestrictions = {
  bodyIncludes: [],
  semantic: "",
  senderAddresses: [],
  subjectIncludes: [],
};

/**
 * A plain sentence for when an action runs. Senders match any listed address;
 * subject and body phrases must all appear, as the runtime checks them.
 */
export const describeActionRestrictions = (
  restrictions: ActionRestrictions
) => {
  const either = new Intl.ListFormat("en", { type: "disjunction" });
  const every = new Intl.ListFormat("en", { type: "conjunction" });
  const parts: string[] = [];
  const senders = restrictions.senderAddresses;
  if (senders.length > 0) {
    parts.push(
      `from ${either.format(
        senders.length > 2
          ? [...senders.slice(0, 2), `${senders.length - 2} more`]
          : senders
      )}`
    );
  }
  if (restrictions.subjectIncludes.length > 0) {
    parts.push(
      `subject contains ${every.format(restrictions.subjectIncludes.map((term) => `“${term}”`))}`
    );
  }
  if (restrictions.bodyIncludes.length > 0) {
    parts.push(
      `message contains ${every.format(restrictions.bodyIncludes.map((term) => `“${term}”`))}`
    );
  }
  const semantic = restrictions.semantic.trim();
  if (semantic) {
    parts.push(`looks like ${semantic.replace(/[.!]+$/u, "")}`);
  }
  if (parts.length === 0) {
    return "All incoming mail";
  }
  const sentence = parts.join(", ");
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`;
};
