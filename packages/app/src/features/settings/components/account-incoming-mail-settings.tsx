"use client";

import {
  AmountRow,
  DollarField,
} from "@quieter/app/features/settings/components/account-credits-settings";
import {
  SettingsCard,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { USER_BILLING_QUERY_KEY } from "@quieter/app/features/settings/domain/billing";
import type { UserBillingOverview } from "@quieter/app/features/settings/domain/billing";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { MAX_TOP_UP_LIMIT_CENTS } from "@quieter/billing/plans";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Fieldset } from "@quieter/ui/fieldset";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

const moneyFormatter = new Intl.NumberFormat("en-US", {
  currency: "USD",
  style: "currency",
});

export const AccountIncomingMailSettings = ({
  incomingMail,
}: {
  incomingMail: NonNullable<UserBillingOverview["account"]["incomingMail"]>;
}) => {
  const queryClient = useQueryClient();
  const savedLimit = incomingMail.creditLimitCents / 100;
  const [limit, setLimit] = useState<number | null>(savedLimit);
  const mutation = useMutation({
    ...orpc.billing.updateIncomingMailLimit.mutationOptions(),
    onError: (error) => {
      toastError(error, {
        boundary: "billing",
        fallback: "Could not save the limit for incoming mail.",
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: USER_BILLING_QUERY_KEY });
      toast.success("Limit for incoming mail saved.");
    },
  });
  return (
    <SettingsSection
      title="Incoming mail"
      description="Your plan includes an allowance for the mail your teams receive. When it is used up, new mail stops until your next billing period."
    >
      <Fieldset bare disabled={mutation.isPending}>
        <SettingsCard>
          <SettingsInsetRows>
            {incomingMail.isStopped && (
              <SettingsInsetRow>
                <SettingsRowText title="New mail is stopped">
                  Senders get an error. Raise the amount below or upgrade your
                  plan to receive mail again within a few minutes.
                </SettingsRowText>
              </SettingsInsetRow>
            )}
            <SettingsInsetRow className="justify-between">
              <SettingsRowText title="Allowance used">
                Shared across every team you pay for. Starts again each billing
                period.
              </SettingsRowText>
              <span className="shrink-0 font-mono text-body font-medium text-fg">
                {`${moneyFormatter.format(incomingMail.allowanceUsedCents / 100)} of ${moneyFormatter.format(incomingMail.allowanceCents / 100)}`}
              </span>
            </SettingsInsetRow>
            <AmountRow>
              <SettingsRowText title="Credits for more incoming mail">
                {incomingMail.creditsUsedCents > 0
                  ? `Keep receiving mail after the allowance, up to this amount each billing period. ${moneyFormatter.format(incomingMail.creditsUsedCents / 100)} used so far.`
                  : "Keep receiving mail after the allowance, up to this amount each billing period. At $0, incoming mail never uses your credits."}
              </SettingsRowText>
              <DollarField
                label="Credits for more incoming mail"
                maximum={MAX_TOP_UP_LIMIT_CENTS / 100}
                minimum={0}
                onChange={setLimit}
                value={limit}
              />
            </AmountRow>
            <SettingsInsetRow>
              <ActionFooter>
                <Button
                  disabled={limit === null || limit === savedLimit}
                  onClick={() => {
                    mutation.mutate({
                      limitCents: Math.round((limit ?? 0) * 100),
                    });
                  }}
                  pending={mutation.isPending}
                  pendingLabel="Saving…"
                  size="sm"
                >
                  Save changes
                </Button>
              </ActionFooter>
            </SettingsInsetRow>
          </SettingsInsetRows>
        </SettingsCard>
      </Fieldset>
    </SettingsSection>
  );
};
