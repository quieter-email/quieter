import { ORPCError } from "@orpc/client";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { rpc } from "@quieter/app/lib/orpc";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { Input } from "@quieter/ui/input";
import {
  SettingsCard,
  SettingsInsetFieldRow,
  SettingsInsetRow,
  SettingsInsetRows,
  SettingsRowText,
  SettingsSectionLayout,
} from "@quieter/ui/settings-layout";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

type Review = Parameters<typeof rpc.operations.updateWaitlistNotice>[0];
type ApplicantQuery = Parameters<typeof rpc.operations.waitlistApplicants>[0];
type Cursor = NonNullable<ApplicantQuery["after"]>;

const filters = [
  { label: "Needs review", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Sent", value: "sent" },
] as const satisfies readonly {
  label: string;
  value: ApplicantQuery["filter"];
}[];

const dateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export const OperationsWaitlist = () => {
  const [filter, setFilter] = useState<ApplicantQuery["filter"]>("pending");
  const [search, setSearch] = useState("");
  const [searchDraft, setSearchDraft] = useState("");
  const [pages, setPages] = useState<Cursor[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const queryClient = useQueryClient();
  const applicants = useQuery(
    orpc.operations.waitlistApplicants.queryOptions({
      gcTime: 0,
      input: { after: pages.at(-1), filter, search },
    })
  );
  const updateNotice = useMutation(
    orpc.operations.updateWaitlistNotice.mutationOptions({
      onError: (error) => {
        toastError(error, { boundary: "operations-waitlist-notice" });
        if (
          error instanceof ORPCError &&
          (error.code === "CONFLICT" || error.code === "NOT_FOUND")
        ) {
          setReview(null);
        }
      },
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.operations.waitlistApplicants.key(),
        });
      },
      onSuccess: ({ status }, { email }) => {
        setReview(null);
        setFilter(status);
        setPages([]);
        setSearchDraft(email);
        setSearch(email);
        toast.success(
          status === "approved" ? "Approval recorded." : "Sending recorded."
        );
      },
    })
  );
  const accessChanged = [applicants.error, updateNotice.error].some(
    (error) =>
      error instanceof ORPCError &&
      (error.code === "FORBIDDEN" || error.code === "UNAUTHORIZED")
  );
  if (accessChanged) {
    return <Text role="alert">Your access to Operations has changed.</Text>;
  }
  const nextAfter = applicants.isError ? undefined : applicants.data?.nextAfter;
  const approving = review?.action === "approve";
  return (
    <div className="max-w-180">
      <SettingsSectionLayout
        description="Approve one address at a time. The approving operator sends the notice through the approved access process and then records it here."
        title="Waitlist applicants"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ToggleGroup
            aria-label="Applicant status"
            onValueChange={(values) => {
              const next = filters.find(({ value }) => value === values[0]);
              if (next !== undefined) {
                setFilter(next.value);
                setPages([]);
              }
            }}
            size="compact"
            value={[filter]}
            variant="subtle"
          >
            {filters.map(({ label, value }) => (
              <Toggle key={value} size="compact" value={value}>
                {label}
              </Toggle>
            ))}
          </ToggleGroup>
          <Button
            disabled={applicants.isFetching}
            onClick={() => void applicants.refetch()}
            size="sm"
            variant="secondary"
          >
            Refresh
          </Button>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(searchDraft.trim());
            setPages([]);
          }}
        >
          <Input
            aria-label="Search applicant email"
            maxLength={254}
            onChange={(event) => {
              setSearchDraft(event.target.value);
            }}
            placeholder="Search email addresses"
            value={searchDraft}
          />
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
        <SettingsCard>
          <SettingsInsetRows>
            {applicants.isPending ? (
              <SettingsInsetRow>
                <output className="text-body-sm text-muted-fg">
                  Loading applicants…
                </output>
              </SettingsInsetRow>
            ) : null}
            {applicants.isError ? (
              <SettingsInsetRow className="justify-between">
                <Text role="alert" tone="destructive">
                  Couldn’t load applicants.
                </Text>
                <Button
                  onClick={() => void applicants.refetch()}
                  size="sm"
                  variant="secondary"
                >
                  Try again
                </Button>
              </SettingsInsetRow>
            ) : null}
            {!applicants.isError && applicants.data?.rows.length === 0 ? (
              <SettingsInsetRow>
                <output className="text-body-sm text-muted-fg">
                  No applicants match this view.
                </output>
              </SettingsInsetRow>
            ) : null}
            {applicants.isError
              ? null
              : applicants.data?.rows.map((entry) => (
                  <SettingsInsetFieldRow key={entry.email}>
                    <SettingsRowText title={entry.email}>
                      Joined {dateTime.format(entry.createdAt)}
                      {entry.approvedAt === null ? null : (
                        <div>
                          Approved by {entry.approvedByName} on{" "}
                          {dateTime.format(entry.approvedAt)}
                        </div>
                      )}
                      {entry.recordedSentAt === null ? null : (
                        <div>
                          Sending recorded on{" "}
                          {dateTime.format(entry.recordedSentAt)}
                        </div>
                      )}
                    </SettingsRowText>
                    {filter === "pending" ? (
                      <Button
                        aria-label={`Approve access notice for ${entry.email}`}
                        disabled={updateNotice.isPending}
                        onClick={() => {
                          setReview({ action: "approve", email: entry.email });
                        }}
                        size="sm"
                        variant="secondary"
                      >
                        Approve notice
                      </Button>
                    ) : null}
                    {entry.canRecordSent ? (
                      <Button
                        aria-label={`Record sending to ${entry.email}`}
                        disabled={updateNotice.isPending}
                        onClick={() => {
                          setReview({
                            action: "record-sent",
                            email: entry.email,
                          });
                        }}
                        size="sm"
                        variant="secondary"
                      >
                        Record as sent
                      </Button>
                    ) : null}
                  </SettingsInsetFieldRow>
                ))}
          </SettingsInsetRows>
          {pages.length > 0 || nextAfter !== undefined ? (
            <SettingsInsetRow className="justify-end">
              <Button
                disabled={pages.length === 0}
                onClick={() => {
                  setPages((current) => current.slice(0, -1));
                }}
                size="sm"
                variant="secondary"
              >
                Previous
              </Button>
              <Button
                disabled={nextAfter === undefined}
                onClick={() => {
                  if (nextAfter !== undefined) {
                    setPages((current) => [...current, nextAfter]);
                  }
                }}
                size="sm"
                variant="secondary"
              >
                Next
              </Button>
            </SettingsInsetRow>
          ) : null}
        </SettingsCard>
      </SettingsSectionLayout>
      <AlertDialog
        open={review !== null}
        onOpenChange={(open) => {
          if (!open && !updateNotice.isPending) {
            setReview(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {approving
                ? "Approve this access notice?"
                : "Record this notice as sent?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {approving ? (
                <>
                  Approve delivery to{" "}
                  <strong className="wrap-anywhere">{review?.email}</strong>{" "}
                  once this applicant is eligible for access. You’ll be
                  responsible for sending through the approved access process.
                </>
              ) : (
                <>
                  Confirm you already sent the access notice to{" "}
                  <strong className="wrap-anywhere">{review?.email}</strong>{" "}
                  through the approved access process.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={updateNotice.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={review === null || updateNotice.isPending}
              onClick={() => {
                if (review !== null) {
                  updateNotice.mutate(review);
                }
              }}
              pending={updateNotice.isPending}
              pendingLabel="Recording…"
            >
              {approving ? "Approve notice" : "Record as sent"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
