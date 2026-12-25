"use client";

import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import { isGmailSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { appRuntime } from "@quieter/app/runtime";
import type { RouterInputs } from "@quieter/orpc";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, domAnimation, LazyMotion } from "motion/react";
import { useRef, useState } from "react";

import { PersonalGmailInbox } from "./personal-gmail-inbox";
import {
  SettingsCard,
  SettingsErrorState,
  SettingsInlineLoading,
  SettingsInsetFieldRow,
  SettingsRowText,
  SettingsSection,
} from "./settings-layout";

type SwitchRequest = RouterInputs["mail"]["switchPersonalGmail"];

type PersonalGmailSettingsProps = {
  emailAddress: string;
  mailboxId: string;
};

const EnrolledMailboxSettings = ({
  emailAddress,
  mailboxId,
}: PersonalGmailSettingsProps) => {
  const client = useQueryClient();
  const summary = useRef<HTMLOutputElement>(null);
  const options = orpc.mail.personalGmailStatus.queryOptions({
    input: { mailboxId },
  });
  const status = useQuery({
    ...options,
    gcTime: 0,
    refetchInterval: ({ state }) => {
      if (!state.data) {
        return false;
      }
      return state.data.blockers.length > 0 ? 5000 : 30_000;
    },
  });
  const [request, setRequest] = useState<SwitchRequest | null>(null);
  const approval = useQuery({
    ...orpc.mail.personalGmailStatus.queryOptions({
      input: { mailboxId, reviewRequestId: request?.requestId },
    }),
    enabled: request?.target === "staging" && request.mailboxId === mailboxId,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const change = useMutation(
    orpc.mail.switchPersonalGmail.mutationOptions({
      mutationKey: ["mail", "switch-personal-gmail", mailboxId],
      onError: (error) => {
        toastError(error, {
          boundary: "mailbox-settings",
          fallback:
            "Could not confirm the switch. Check the mailbox status before trying again.",
        });
      },
      onSettled: async () => {
        setRequest(null);
        await client.invalidateQueries({ queryKey: options.queryKey });
      },
    })
  );

  const current = status.data;
  if (status.isError && !current) {
    return (
      <SettingsErrorState
        message="Could not check the mailbox status."
        onRetry={() => {
          void status.refetch();
        }}
      />
    );
  }
  if (!current) {
    return null;
  }

  const active = current.phase === "active";
  const staging = current.owner === "staging";
  const blocked = current.blockers.length > 0;
  const inboxBuild = current.buildId ?? current.availableBuildId;
  let title = "Switch needs attention";
  let description =
    "Mail keeps arriving. Changes are paused until the switch finishes.";
  if (active) {
    title = `Processing in ${current.owner}`;
    description = staging
      ? "Your Gmail connection stays in production. Use the limited inbox here to manage mail."
      : "Production handles changes, automations and alerts for this mailbox.";
  } else if (current.phase === "switching" && current.target !== null) {
    title = `Switching to ${current.target}`;
    description = "Confirm the switch again to resume processing new mail.";
  }
  const start = (target: SwitchRequest["target"]) => {
    change.reset();
    setRequest({
      buildId: target === "staging" ? current.availableBuildId : null,
      expectedEpoch: current.epoch,
      mailboxId,
      requestId: crypto.randomUUID(),
      target,
    });
  };
  const returning = request?.target === "production";
  const review = approval.data?.review;
  const outdated =
    request !== null &&
    (status.isError ||
      request.mailboxId !== mailboxId ||
      request.expectedEpoch !== current.epoch ||
      (!returning &&
        (request.buildId !== current.availableBuildId ||
          blocked ||
          (approval.isSuccess &&
            (!review ||
              approval.data?.epoch !== request.expectedEpoch ||
              approval.data.availableBuildId !== request.buildId)))));
  const canConfirm =
    request !== null &&
    !change.isPending &&
    !outdated &&
    (returning ||
      (approval.isSuccess &&
        !approval.isFetching &&
        review?.problems.length === 0));
  return (
    <SettingsSection title="Mailbox processing">
      <SettingsCard>
        <SettingsInsetFieldRow>
          <SettingsRowText
            title={
              <output ref={summary} tabIndex={-1}>
                {title}
              </output>
            }
          >
            {status.isError
              ? "Could not refresh the mailbox status."
              : description}
            {active && staging && current.buildId !== null && (
              <p className="wrap-anywhere">Active build {current.buildId}</p>
            )}
            {current.availableBuildId === null && !staging && (
              <p>No staging build is available.</p>
            )}
            <LazyMotion features={domAnimation}>
              <AnimatePresence initial={false}>
                {blocked && (
                  <MailLayoutRegion>
                    <ul
                      aria-live="polite"
                      className="mt-2 list-inside list-disc"
                    >
                      {current.blockers.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </MailLayoutRegion>
                )}
              </AnimatePresence>
            </LazyMotion>
          </SettingsRowText>
          <div className="flex w-full flex-col gap-2 @md:w-auto @md:shrink-0">
            {active && inboxBuild !== null && (
              <PersonalGmailInbox
                mailboxId={mailboxId}
                epoch={current.epoch}
                buildId={inboxBuild}
                active={staging}
              />
            )}
            {status.isError && (
              <Button
                onClick={() => {
                  void status.refetch();
                }}
                pending={status.isFetching}
                size="sm"
                variant="secondary"
              >
                Retry status check
              </Button>
            )}
            {!status.isError &&
              (active ? !staging : current.target === "staging") && (
                <Button
                  disabled={
                    change.isPending ||
                    current.availableBuildId === null ||
                    blocked
                  }
                  onClick={() => {
                    start("staging");
                  }}
                  size="sm"
                  variant="secondary"
                >
                  {active ? "Switch to staging" : "Resume switch"}
                </Button>
              )}
            {!status.isError && (staging || !active) && (
              <Button
                disabled={change.isPending}
                onClick={() => {
                  start("production");
                }}
                size="sm"
                variant="secondary"
              >
                Return to production
              </Button>
            )}
          </div>
        </SettingsInsetFieldRow>
      </SettingsCard>
      <AlertDialog
        open={request !== null}
        onOpenChange={(open) => {
          if (!open && !change.isPending) {
            setRequest(null);
          }
        }}
      >
        <AlertDialogContent
          className="flex max-h-[85dvh] flex-col"
          finalFocus={() =>
            change.isPending || change.isSuccess ? summary.current : true
          }
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {returning
                ? "Return processing to production?"
                : "Switch processing to staging?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Changes to <span className="wrap-anywhere">{emailAddress}</span>{" "}
              pause while work in progress finishes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody
            className="min-h-0 overflow-y-auto wrap-anywhere"
            spacing="3"
          >
            {returning ? (
              <p className="text-body text-muted-fg">
                Production will resume automations and alerts once pending
                changes are resolved. Changes already made in staging will
                remain in Gmail and connected apps.
              </p>
            ) : (
              <>
                <p className="text-body text-muted-fg">
                  Staging will process real mail. Your Gmail connection stays in
                  production, where you can manage mail in the limited inbox.
                </p>
                <p className="text-body text-muted-fg">
                  Your automations can change Gmail and connected apps. Existing
                  webhooks and connected apps will keep receiving updates.
                </p>
                {approval.isPending && (
                  <SettingsInlineLoading label="Checking automations" />
                )}
                {approval.isError && (
                  <SettingsErrorState
                    message="Could not check the mailbox automations."
                    onRetry={() => {
                      void approval.refetch();
                    }}
                  />
                )}
                {review && !outdated && (
                  <dl className="grid gap-3 text-body">
                    <div>
                      <dt className="font-medium">Automatic processing</dt>
                      <dd className="text-muted-fg">
                        {[
                          review.preferences.autoLabelEnabled && "Label mail",
                          review.preferences.importantMailEnabled &&
                            "Identify important mail",
                          review.preferences.verificationCodeExtraction &&
                            "Find verification codes",
                        ]
                          .filter(Boolean)
                          .join(", ") || "None"}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Enabled label rules</dt>
                      <dd className="text-muted-fg">
                        {review.labels.join(", ") || "None"}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">Enabled Actions</dt>
                      <dd className="whitespace-pre-line text-muted-fg">
                        {review.actions.map(({ name }) => name).join("\n") ||
                          "None"}
                      </dd>
                    </div>
                    <div>
                      <dt className="font-medium">
                        Connected accounts used by Actions
                      </dt>
                      <dd className="whitespace-pre-line text-muted-fg">
                        {[
                          ...new Set(
                            review.actions.flatMap(({ accounts }) => accounts)
                          ),
                        ].join("\n") || "None"}
                      </dd>
                    </div>
                  </dl>
                )}
                {review && review.problems.length > 0 && (
                  <p
                    className="text-body whitespace-pre-line text-destructive"
                    role="alert"
                  >
                    {review.problems.join("\n")}
                  </p>
                )}
                <p className="text-body text-muted-fg">
                  The limited inbox sends to one recipient at a time. Once you
                  confirm, the message sends immediately without Undo.
                </p>
                <p className="text-caption wrap-anywhere text-muted-fg">
                  Staging build {request?.buildId}
                </p>
              </>
            )}
            {outdated && (
              <p className="text-body text-destructive" role="alert">
                Mailbox status changed. Cancel and review the current settings.
              </p>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={change.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={!canConfirm}
              onClick={() => {
                if (canConfirm) {
                  change.mutate({
                    ...request,
                    reviewDigest: returning ? undefined : review?.digest,
                  });
                }
              }}
              pending={change.isPending}
              pendingLabel="Switching…"
            >
              {returning ? "Return" : "Switch to staging"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
};

export const PersonalGmailSettings = (props: PersonalGmailSettingsProps) => {
  const available =
    appRuntime.platform !== "desktop" &&
    !isGmailSandboxMailboxId(props.mailboxId);
  const access = useQuery({
    ...orpc.operations.access.queryOptions({ gcTime: 0 }),
    enabled: available,
    refetchInterval: (query) =>
      query.state.data?.allowed === true ? 30_000 : false,
  });
  if (!available || !access.isSuccess || !access.data.allowed) {
    return null;
  }
  return <EnrolledMailboxSettings {...props} />;
};
