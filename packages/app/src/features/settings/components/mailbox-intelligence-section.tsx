"use client";

import {
  useSemanticIndexingActions,
  useSemanticSearchPreparation,
} from "@quieter/app/features/semantic-search/use-semantic-search";
import { Button } from "@quieter/ui/button";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import type { ReactNode } from "react";

import { floorToCents, formatHistoryDate } from "../domain/older-mail";
import type { OlderMailFeature } from "../domain/older-mail";
import { FeatureCoverage } from "./mailbox-preference-controls";
import { OlderMailSettings } from "./older-mail-settings";
import type { OlderMailSettingsProps } from "./older-mail-settings";
import {
  SettingsCard,
  SettingsInlineLoading,
  SettingsInsetRows,
  SettingsRow,
  SettingsSection,
} from "./settings-layout";
import { useOlderMail, useOlderMailCoverage } from "./use-older-mail";

/** How far back a feature reaches, or undefined while that is unknown. */
export const useFeatureCoverageLabel = (
  mailboxId: string,
  enabled: boolean
) => {
  const status = useOlderMailCoverage(mailboxId, enabled);
  return (feature: OlderMailFeature) => {
    if (status?.allMail.includes(feature) === true) {
      return feature === "autoLabel"
        ? "All inbox mail reviewed"
        : "All incoming mail reviewed";
    }
    const since = status?.coverage[feature];
    if (status?.partialCoverage.includes(feature) === true && since === null) {
      return "Some older mail";
    }
    if (since === null) {
      return "New mail only";
    }
    if (since === undefined) {
      return since;
    }
    if (feature === "search") {
      return `Oldest email from ${formatHistoryDate(since)}`;
    }
    return feature === "autoLabel"
      ? `Inbox since ${formatHistoryDate(since)}`
      : `Since ${formatHistoryDate(since)}`;
  };
};

const RelatedSearchRow = ({
  mailboxId,
  shared,
  hasAutomationAccess,
}: {
  hasAutomationAccess: boolean;
  mailboxId: string;
  shared: boolean;
}) => {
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
  const getCoverageLabel = useFeatureCoverageLabel(
    mailboxId,
    hasAutomationAccess
  );
  const title = "Related email search";

  if (preparation.isPending) {
    return (
      <SettingsRow
        action={<SettingsInlineLoading label="Checking related email search" />}
        title={title}
      >
        Find emails by meaning, even when the words differ.
      </SettingsRow>
    );
  }
  if (preparation.isError) {
    return (
      <SettingsRow
        action={
          <Button
            onClick={() => {
              void preparation.refetch();
            }}
            pending={preparation.isFetching}
            size="sm"
            variant="secondary"
          >
            Try again
          </Button>
        }
        title={title}
      >
        Could not check this setting.
      </SettingsRow>
    );
  }
  const { active } = preparation.data;
  const checked = indexing.isPending ? indexing.variables === "resume" : active;
  const coverage = checked ? getCoverageLabel("search") : undefined;
  let description = "Find emails by meaning, even when the words differ.";
  if (checked && shared) {
    description +=
      " Turning this off only affects your account. Other members can keep it on.";
  } else if (!checked && preparation.data.paused) {
    description += shared
      ? " This is off for your account."
      : " Emails already processed stay searchable.";
  }
  return (
    <SettingsRow
      action={
        <div className="flex items-center gap-4">
          <FeatureCoverage placement="action">{coverage}</FeatureCoverage>
          <Switch
            aria-label={title}
            checked={checked}
            disabled={!active && payer.data === undefined}
            onCheckedChange={(next) => {
              indexing.mutate(next ? "resume" : "pause");
            }}
            pending={indexing.isPending}
            size="sm"
          >
            <SwitchThumb />
          </Switch>
        </div>
      }
      title={title}
    >
      {description}
      <FeatureCoverage placement="text">{coverage}</FeatureCoverage>
    </SettingsRow>
  );
};

const MailboxOlderMail = ({ mailboxId }: { mailboxId: string }) => {
  const {
    change,
    error,
    olderMail,
    preview,
    previewError,
    review,
    setReview,
    start,
  } = useOlderMail(mailboxId);
  const { data } = olderMail;

  if (data === undefined) {
    return (
      <SettingsSection title="Older mail">
        <SettingsCard>
          <SettingsRow
            action={
              error === null ? (
                <SettingsInlineLoading label="Loading older mail" />
              ) : (
                <Button
                  onClick={() => {
                    void olderMail.refetch();
                  }}
                  pending={olderMail.isFetching}
                  size="sm"
                  variant="secondary"
                >
                  Try again
                </Button>
              )
            }
            title="Include older mail"
          >
            {error ?? "Checking what is already included."}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
    );
  }

  let pendingAction: OlderMailSettingsProps["pendingAction"] = null;
  if (start.isPending) {
    pendingAction = "start";
  } else if (change.isPending) {
    pendingAction = change.variables.action;
  }
  return (
    <OlderMailSettings
      data={data}
      now={new Date(olderMail.dataUpdatedAt)}
      onChange={({ action, additional, funding }) => {
        if (data.run !== null) {
          change.mutate({
            action,
            additional:
              additional === undefined ? undefined : floorToCents(additional),
            funding,
            mailboxId,
            reviewedMax: data.run.max,
            runId: data.run.id,
          });
        }
      }}
      onReviewChange={setReview}
      onStart={(max, funding) => {
        if (review !== null && preview.data !== undefined) {
          start.mutate({
            ...review,
            funding,
            mailboxId,
            max: floorToCents(max),
            previewToken: preview.data.previewToken,
          });
        }
      }}
      pendingAction={pendingAction}
      preview={{
        data: preview.data,
        error: previewError,
        isUpdating: preview.isFetching,
        onRetry: () => {
          void preview.refetch();
        },
      }}
      review={review}
    />
  );
};

export const MailboxIntelligenceSection = ({
  children,
  connected,
  hasAutomationAccess,
  mailboxId,
  shared,
}: {
  children?: ReactNode;
  connected: boolean;
  hasAutomationAccess: boolean;
  mailboxId: string;
  shared: boolean;
}) => (
  <>
    <SettingsSection
      anchor="intelligence"
      description="These run on new mail as it arrives."
      title="Intelligence"
    >
      <SettingsCard>
        <SettingsInsetRows>
          {connected && (
            <RelatedSearchRow
              hasAutomationAccess={hasAutomationAccess}
              key={mailboxId}
              mailboxId={mailboxId}
              shared={shared}
            />
          )}
          {children}
        </SettingsInsetRows>
      </SettingsCard>
    </SettingsSection>
    {connected && hasAutomationAccess && (
      <MailboxOlderMail key={`older-mail-${mailboxId}`} mailboxId={mailboxId} />
    )}
  </>
);
