"use client";

import { Tick02Icon } from "@hugeicons/core-free-icons";
import { AuthLayout } from "@quieter/app/components/auth-layout";
import { signOutWebSession } from "@quieter/app/lib/auth";
import { toastError } from "@quieter/app/lib/error-toast";
import { appFetch } from "@quieter/app/runtime";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import { Fieldset } from "@quieter/ui/fieldset";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { Separator } from "@quieter/ui/separator";
import { Text } from "@quieter/ui/text";
import { useMutation } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useId, useState } from "react";
import { z } from "zod";

import type { getMcpConsent } from "#/lib/mcp-oauth.functions";

const routeApi = getRouteApi("/_app/oauth/consent");
const consentResponseSchema = z.object({ url: z.string().min(1) });
const consentErrorSchema = z.object({ message: z.string().min(1) });

type Consent = NonNullable<
  Awaited<ReturnType<typeof getMcpConsent>>["consent"]
>;

const AccessCheckbox = ({
  checked,
  description,
  disabled,
  indeterminate,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  description?: string | null;
  disabled: boolean;
  indeterminate?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) => {
  const id = useId();
  return (
    <label
      className="flex min-w-0 flex-1 cursor-default items-start gap-3 py-1.5"
      htmlFor={id}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        id={id}
        indeterminate={indeterminate}
        onCheckedChange={onCheckedChange}
      >
        <CheckboxIndicator />
      </Checkbox>
      <span className="min-w-0 flex-1 wrap-anywhere">
        <Text as="span" className="block" size="sm">
          {label}
        </Text>
        {description ? (
          <Text as="span" className="block" size="caption" tone="muted">
            {description}
          </Text>
        ) : null}
      </span>
    </label>
  );
};

const McpConsentForm = ({ consent }: { consent: Consent }) => {
  const { email, sessionId, userId } = routeApi.useLoaderData();
  const search = routeApi.useSearch();
  const loginHref = `/oauth/login?${new URLSearchParams(search)}`;
  const [access, setAccess] = useState(consent.access);
  const [mailboxSearch, setMailboxSearch] = useState("");
  const { mailboxes } = consent;
  const selectedIds = new Set(access.mailboxIds);
  const unselectedIds = mailboxes
    .filter(({ id }) => !selectedIds.has(id))
    .map(({ id }) => id);
  const excludedIds = [...unselectedIds, ...access.hiddenExcludedMailboxIds];
  const allMailboxesSelected = unselectedIds.length === 0;
  const includesAllMailboxes =
    access.includeFutureMailboxes && excludedIds.length === 0;

  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- The page leaves for the connecting app after a decision.
  const decisionMutation = useMutation({
    mutationFn: async (accept: boolean) => {
      const futureMailboxes = includesAllMailboxes
        ? { kind: "all" }
        : { ids: excludedIds, kind: "all-except" };
      const response = await appFetch("/api/auth/oauth2/consent", {
        body: JSON.stringify({
          accept,
          access: accept
            ? {
                mailboxes: access.includeFutureMailboxes
                  ? futureMailboxes
                  : { ids: access.mailboxIds, kind: "selected" },
                permissions: access.permissions,
              }
            : undefined,
          expectedUserId: userId,
          oauth_query: consent.query,
        }),
        credentials: "same-origin",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
        },
        method: "POST",
      });
      if (response.status === 400 || response.status === 409) {
        const error = consentErrorSchema.safeParse(
          await response.json().catch(() => null)
        );
        if (error.success) {
          throw Object.assign(new Error(error.data.message), {
            status: response.status,
          });
        }
      }
      if (!response.ok) {
        throw new Error("Could not finish connecting the app.");
      }
      return consentResponseSchema.parse(await response.json()).url;
    },
    mutationKey: ["auth", "mcp", "consent"],
    onError: (error) => {
      toastError(error, {
        boundary: "mcp-consent",
        fallback: "Could not finish. Start again from the app.",
      });
    },
    onSuccess: (url) => {
      window.location.assign(url);
    },
  });
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Signing out clears every cached query.
  const switchAccountMutation = useMutation({
    mutationFn: signOutWebSession,
    mutationKey: ["auth", "mcp", "switch-account"],
    onError: (error) => {
      toastError(error, { boundary: "mcp-switch-account" });
    },
    onSuccess: (deviceCleanup) => {
      window.location.assign(
        deviceCleanup === "unavailable"
          ? `${loginHref}&deviceCleanup=unavailable`
          : loginHref
      );
    },
  });

  const isBusy =
    decisionMutation.isPending ||
    decisionMutation.isSuccess ||
    switchAccountMutation.isPending;
  const isFullAccess =
    includesAllMailboxes &&
    access.permissions.send &&
    access.permissions.delete &&
    (consent.mailOnly ||
      (access.permissions.manage && access.permissions.billing));
  const initialIds = new Set(consent.access.mailboxIds);
  const searchText = mailboxSearch.trim().toLowerCase();
  const listedMailboxes = [
    ...mailboxes.filter(({ id }) => initialIds.has(id)),
    ...mailboxes.filter(({ id }) => !initialIds.has(id)),
  ].filter(({ email: address, name }) =>
    `${address} ${name ?? ""}`.toLowerCase().includes(searchText)
  );
  const setAllMailboxes = (selected: boolean) => {
    setAccess((current) => ({
      ...current,
      mailboxIds: selected ? mailboxes.map(({ id }) => id) : [],
    }));
  };
  const setPermission = (
    permission: keyof Consent["access"]["permissions"],
    allowed: boolean
  ) => {
    setAccess((current) => ({
      ...current,
      permissions: { ...current.permissions, [permission]: allowed },
    }));
  };

  return (
    <AuthLayout title={`Connect ${consent.clientName}?`}>
      <p className="mt-4 text-center text-body text-muted-fg">
        Signed in as {email}
      </p>
      <Fieldset aria-label="Access" className="mt-6">
        <Button
          aria-pressed={isFullAccess}
          disabled={isBusy}
          onClick={() => {
            setAccess((current) => ({
              hiddenExcludedMailboxIds: [],
              includeFutureMailboxes: true,
              mailboxIds: mailboxes.map(({ id }) => id),
              permissions: {
                billing: consent.mailOnly ? current.permissions.billing : true,
                delete: true,
                manage: consent.mailOnly ? current.permissions.manage : true,
                send: true,
              },
            }));
          }}
          type="button"
          variant="secondary"
        >
          {isFullAccess ? <Icon aria-hidden icon={Tick02Icon} /> : null}
          Full access
        </Button>
        <div>
          {mailboxes.length > 0 ? (
            <Collapsible>
              <div className="flex items-center gap-3">
                <AccessCheckbox
                  checked={allMailboxesSelected}
                  disabled={isBusy}
                  indeterminate={!allMailboxesSelected && selectedIds.size > 0}
                  label="All mailboxes"
                  onCheckedChange={setAllMailboxes}
                />
                <CollapsibleTrigger
                  aria-label={`Choose mailboxes, ${selectedIds.size} of ${mailboxes.length} selected`}
                  className="shrink-0"
                  variant="text"
                >
                  {selectedIds.size} of {mailboxes.length}
                </CollapsibleTrigger>
              </div>
              <CollapsiblePanel keepMounted={false}>
                <div className="grid gap-2 py-2">
                  {mailboxes.length > 6 ? (
                    <Input
                      aria-label="Search mailboxes"
                      onChange={(event) => {
                        setMailboxSearch(event.target.value);
                      }}
                      placeholder="Search mailboxes"
                      type="search"
                      value={mailboxSearch}
                    />
                  ) : null}
                  <div className="-mr-2 max-h-56 scroll-fade-y overflow-y-auto pr-2 pl-7">
                    {listedMailboxes.map((mailbox) => (
                      <AccessCheckbox
                        checked={selectedIds.has(mailbox.id)}
                        description={
                          mailbox.name === mailbox.email ? null : mailbox.name
                        }
                        disabled={isBusy}
                        key={mailbox.id}
                        label={mailbox.email}
                        onCheckedChange={(checked) => {
                          setAccess((current) => ({
                            ...current,
                            mailboxIds: checked
                              ? [...current.mailboxIds, mailbox.id]
                              : current.mailboxIds.filter(
                                  (id) => id !== mailbox.id
                                ),
                          }));
                        }}
                      />
                    ))}
                    {listedMailboxes.length === 0 ? (
                      <Text className="my-1.5" size="sm" tone="muted">
                        No matches
                      </Text>
                    ) : null}
                  </div>
                </div>
              </CollapsiblePanel>
            </Collapsible>
          ) : null}
          <AccessCheckbox
            checked={access.includeFutureMailboxes}
            disabled={isBusy}
            label="Future mailboxes"
            onCheckedChange={(includeFutureMailboxes) => {
              setAccess((current) => ({ ...current, includeFutureMailboxes }));
            }}
          />
        </div>
        <Separator />
        <div>
          <AccessCheckbox
            checked={access.permissions.send}
            description={
              !consent.mailOnly && includesAllMailboxes
                ? "Including transactional mail"
                : null
            }
            disabled={isBusy}
            label="Send mail"
            onCheckedChange={(checked) => {
              setPermission("send", checked);
            }}
          />
          <AccessCheckbox
            checked={access.permissions.delete}
            description="Trash, spam, and permanent deletion"
            disabled={isBusy}
            label="Delete mail"
            onCheckedChange={(checked) => {
              setPermission("delete", checked);
            }}
          />
          {consent.mailOnly ? null : (
            <>
              <AccessCheckbox
                checked={access.permissions.manage}
                description="Team access, connected apps, settings, and edits to calendars, chats, and reminders"
                disabled={isBusy}
                label="Manage account and automation"
                onCheckedChange={(checked) => {
                  setPermission("manage", checked);
                }}
              />
              <AccessCheckbox
                checked={access.permissions.billing}
                description="Plan, usage, and billing links"
                disabled={isBusy}
                label="Billing details"
                onCheckedChange={(checked) => {
                  setPermission("billing", checked);
                }}
              />
            </>
          )}
        </div>
        <Text size="caption" tone="muted">
          {consent.mailOnly
            ? "Read and organize selected mailboxes."
            : "Read and organize selected mailboxes. Read calendars, chats, reminders, and team details."}
        </Text>
      </Fieldset>
      <p className="mt-4 text-caption text-muted-fg">
        Unverified app. Only continue if you started this. You will go to{" "}
        <span className="font-medium wrap-anywhere text-fg">
          {consent.destination}
        </span>{" "}
        and stay connected until you{" "}
        {consent.staysConnected ? "disconnect it in settings" : "sign out"}.
      </p>
      <ActionFooter className="mt-6">
        <Button
          disabled={isBusy}
          onClick={() => {
            decisionMutation.mutate(false);
          }}
          type="button"
          variant="secondary"
        >
          Cancel
        </Button>
        <Button
          disabled={isBusy}
          onClick={() => {
            decisionMutation.mutate(true);
          }}
          type="button"
        >
          Connect
        </Button>
      </ActionFooter>
      <Button
        className="mt-3"
        disabled={isBusy}
        fullWidth
        onClick={() => {
          switchAccountMutation.mutate(sessionId);
        }}
        type="button"
        variant="ghost"
      >
        Use another account
      </Button>
    </AuthLayout>
  );
};

export const McpConsentScreen = () => {
  const { consent } = routeApi.useLoaderData();
  return consent === null ? (
    <AuthLayout title="This request expired">
      <p className="mt-4 text-center text-body text-muted-fg">
        Start connecting again from the app you were using.
      </p>
    </AuthLayout>
  ) : (
    <McpConsentForm consent={consent} key={consent.query} />
  );
};
