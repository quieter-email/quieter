import { db } from "@quieter/database/client";
import { organizationMailboxPreferences } from "@quieter/database/schema";
import { eq } from "drizzle-orm";

import {
  assertUserCanManageOrganizationSettings,
  assertUserOrganizationMember,
} from "../mail-domain/service";
import type { MailboxPreferenceKey } from "../mailbox/preference-values";
import { organizationMailboxPreferenceDefaults } from "../mailbox/preference-values";

export const getOrganizationMailboxPreferences = async (input: {
  organizationId: string;
  userId: string;
}) => {
  await assertUserOrganizationMember(input);
  const [preferences] = await db
    .select(organizationMailboxPreferenceDefaults)
    .from(organizationMailboxPreferences)
    .where(
      eq(organizationMailboxPreferences.organizationId, input.organizationId)
    )
    .limit(1);

  return (
    preferences ?? {
      autoLabelEnabled: false,
      includeApiSentMessages: false,
      verificationCodeExtraction: false,
    }
  );
};

export const setOrganizationMailboxPreference = async (input: {
  enabled: boolean;
  key: MailboxPreferenceKey;
  organizationId: string;
  userId: string;
}) =>
  await db.transaction(async (tx) => {
    await assertUserCanManageOrganizationSettings(input, tx, "share");
    const now = new Date();
    const preference = { [input.key]: input.enabled };
    await tx
      .insert(organizationMailboxPreferences)
      .values({
        ...preference,
        createdAt: now,
        organizationId: input.organizationId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        set: { ...preference, updatedAt: now },
        target: organizationMailboxPreferences.organizationId,
      });

    return { enabled: input.enabled, key: input.key };
  });
