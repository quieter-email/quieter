"use client";

import {
  useSemanticIndexingActions,
  useSemanticSearchPreparation,
} from "@quieter/app/features/semantic-search/use-semantic-search";
import { Button } from "@quieter/ui/button";

import {
  SettingsCard,
  SettingsInlineLoading,
  SettingsRow,
  SettingsSection,
} from "./settings-layout";

export const MailboxSearchSettings = ({ mailboxId }: { mailboxId: string }) => {
  const { payer, preparation } = useSemanticSearchPreparation({
    active: true,
    kind: "mail",
    mailboxId,
    poll: false,
  });
  const status = preparation.data;
  const indexing = useSemanticIndexingActions({
    importRecent: status?.canImport,
    kind: "mail",
    mailboxId,
    payer: payer.data?.payer,
  });
  let description =
    "Prepare recent mail in the background using included AI balance.";
  let action;
  if (preparation.isPending) {
    action = <SettingsInlineLoading label="Checking related email indexing" />;
  } else if (preparation.isError) {
    description = "Could not check indexing.";
    action = (
      <Button
        onClick={() => {
          void preparation.refetch();
        }}
        pending={preparation.isFetching}
        size="sm"
        type="button"
        variant="secondary"
      >
        Try again
      </Button>
    );
  } else if (status?.active === true) {
    action = (
      <Button
        onClick={() => {
          indexing.mutate("pause");
        }}
        pending={indexing.isPending}
        size="sm"
        type="button"
        variant="secondary"
      >
        Pause indexing
      </Button>
    );
  } else if (status?.paused === true) {
    description = "Indexing is paused. Emails already indexed stay searchable.";
    action = (
      <Button
        disabled={payer.data === undefined}
        onClick={() => {
          indexing.mutate("resume");
        }}
        pending={indexing.isPending}
        size="sm"
        type="button"
        variant="secondary"
      >
        Resume indexing
      </Button>
    );
  }
  return (
    <SettingsSection title="Search">
      <SettingsCard>
        <SettingsRow action={action} title="Related email indexing">
          {description}
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  );
};
