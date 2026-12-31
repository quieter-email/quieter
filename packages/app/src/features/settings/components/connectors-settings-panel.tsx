"use client";

import {
  Loading03Icon,
  MoreHorizontalIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { runDetached } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import {
  SettingsErrorState,
  SettingsNavigationRow,
  SettingsPageHeader,
  SettingsRow,
  SettingsRows,
  SettingsSection,
} from "@quieter/app/features/settings/components/settings-layout";
import { useSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsDestination } from "@quieter/app/features/settings/domain/settings-destination";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { getConnectorIcon } from "@quieter/app/lib/connector-icons";
import {
  CONNECTORS_QUERY_KEY,
  connectorsQueryOptions,
  openConnectorLink,
} from "@quieter/app/lib/connectors-query";
import type { ConnectorProvider } from "@quieter/app/lib/connectors-query";
import { toastError } from "@quieter/app/lib/error-toast";
import { orpc } from "@quieter/app/lib/orpc";
import type { RouterOutputs } from "@quieter/orpc";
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
import { Button, LinkButton } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@quieter/ui/dropdown-menu";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useId, useState } from "react";

type Connector = RouterOutputs["connectors"]["list"]["connectors"][number];
type ConnectorAccount = Connector["accounts"][number];
type PendingConnection =
  | { kind: "add" }
  | { kind: "reconnect"; connectionId: string }
  | null;

const getAccountLabel = (account: ConnectorAccount) => {
  const identity = account.accountEmail?.trim() || account.displayName?.trim();
  const workspace = account.providerWorkspaceName?.trim();
  return (
    [identity, workspace]
      .filter(
        (part, index, parts) =>
          part !== undefined &&
          part.length > 0 &&
          parts.findIndex(
            (candidate) => candidate?.toLowerCase() === part.toLowerCase()
          ) === index
      )
      .join(", ") || "Connected account"
  );
};

const searchConnectors = (connectors: Connector[], search: string) => {
  const query = search.trim().toLowerCase();
  const byName = connectors.filter(({ displayName }) =>
    displayName.toLowerCase().includes(query)
  );
  // Descriptions share common words, so they only count when no name matches.
  return byName.length > 0
    ? byName
    : connectors.filter(({ description }) =>
        description.toLowerCase().includes(query)
      );
};

const ConnectorIcon = ({ provider }: { provider: ConnectorProvider }) => {
  const icon = getConnectorIcon(provider);
  return (
    <img
      alt=""
      aria-hidden
      className={cn("size-4", icon.className)}
      height={16}
      src={icon.src}
      width={16}
    />
  );
};

const ConnectorDetail = ({ connector }: { connector: Connector }) => {
  const queryClient = useQueryClient();
  const { organizationId } = useSettingsLocation();
  const router = useRouter();
  const [pendingConnection, setPendingConnection] =
    useState<PendingConnection>(null);
  const [disconnectTarget, setDisconnectTarget] =
    useState<ConnectorAccount | null>(null);
  const accessDetailsId = useId();
  const [accessTarget, setAccessTarget] = useState<ConnectorAccount | null>(
    null
  );
  const access = useQuery(
    orpc.connectors.accountAccess.queryOptions({
      enabled: accessTarget !== null,
      input: {
        connectionId: accessTarget?.id ?? "",
        provider: connector.provider,
      },
    })
  );
  const dependencies = useQuery(
    orpc.connectors.actionDependencies.queryOptions({
      enabled: disconnectTarget !== null,
      input: {
        connectionId: disconnectTarget?.id ?? "",
        provider: connector.provider,
      },
    })
  );
  const disconnectMutation = useMutation({
    ...orpc.connectors.disconnect.mutationOptions(),
    mutationKey: ["connectors", "disconnect"],
    onError: (error) => {
      toastError(error, { boundary: "connectors" });
    },
    onSuccess: async () => {
      setDisconnectTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CONNECTORS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: ["calendar"] }),
      ]);
      toast.success("Account disconnected.");
    },
  });
  const startConnection = async (connectionId?: string) => {
    setPendingConnection(
      connectionId ? { connectionId, kind: "reconnect" } : { kind: "add" }
    );
    try {
      await openConnectorLink({
        connectionId,
        provider: connector.provider,
        returnTo: router.buildLocation({
          search: openSettings({
            connectorProvider: connector.provider,
            organizationId,
            tab: "connectors",
          }),
          to: ".",
        }).href,
      });
    } catch (error) {
      toastError(error, {
        boundary: "connectors",
        fallback: "Could not start account setup.",
      });
    } finally {
      setPendingConnection(null);
    }
  };
  const unavailable = !connector.isConfigured;
  const isBusy = pendingConnection !== null || disconnectMutation.isPending;
  const connectButton = (
    <Button
      disabled={unavailable || isBusy}
      onClick={() => {
        runDetached(async () => {
          await startConnection();
        });
      }}
      size="sm"
      type="button"
    >
      {pendingConnection?.kind === "add" && (
        <Icon aria-hidden animation="spin" icon={Loading03Icon} />
      )}
      {connector.accounts.length > 0 ? "Add account" : "Connect account"}
    </Button>
  );

  return (
    <div className="space-y-6">
      <SettingsPageHeader
        action={connector.accounts.length > 0 ? connectButton : undefined}
        title={connector.displayName}
      >
        {connector.description}
      </SettingsPageHeader>
      <SettingsSection
        description="Your connected accounts are private to you."
        title="Accounts"
      >
        <SettingsRows>
          {connector.accounts.length === 0 ? (
            <SettingsRow action={connectButton} title="No accounts connected">
              {unavailable
                ? "Connecting accounts is currently unavailable. Please try again later."
                : `Connect your ${connector.displayName} account to get started.`}
            </SettingsRow>
          ) : (
            connector.accounts.map((account) => {
              const accountLabel = getAccountLabel(account);
              const needsReconnect = account.status !== "connected";
              const isReconnecting =
                pendingConnection?.kind === "reconnect" &&
                pendingConnection.connectionId === account.id;
              const accessOpen = accessTarget?.id === account.id;
              const detailsId = `${accessDetailsId}-${account.id}`;
              return (
                <div key={account.id}>
                  <SettingsRow
                    action={
                      <div className="flex items-center gap-2">
                        {needsReconnect && (
                          <Button
                            disabled={unavailable || isBusy}
                            onClick={() => {
                              runDetached(async () => {
                                await startConnection(account.id);
                              });
                            }}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            {isReconnecting && (
                              <Icon
                                aria-hidden
                                animation="spin"
                                icon={Loading03Icon}
                              />
                            )}
                            Reconnect
                          </Button>
                        )}
                        <Button
                          aria-controls={accessOpen ? detailsId : undefined}
                          aria-expanded={accessOpen}
                          onClick={() => {
                            setAccessTarget(accessOpen ? null : account);
                          }}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          {accessOpen ? "Hide access" : "View access"}
                        </Button>
                        <DropdownMenu>
                          <IconButtonTooltip label="Account actions">
                            <DropdownMenuTrigger
                              render={
                                <Button
                                  aria-label={`Actions for ${accountLabel}`}
                                  disabled={isBusy}
                                  size="icon-sm"
                                  variant="ghost"
                                />
                              }
                            >
                              {isReconnecting ? (
                                <Icon
                                  aria-hidden
                                  animation="spin"
                                  icon={Loading03Icon}
                                />
                              ) : (
                                <Icon aria-hidden icon={MoreHorizontalIcon} />
                              )}
                            </DropdownMenuTrigger>
                          </IconButtonTooltip>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem
                              disabled={unavailable || isBusy}
                              onSelect={() => {
                                runDetached(async () => {
                                  await startConnection(account.id);
                                });
                              }}
                            >
                              Reconnect
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              disabled={isBusy}
                              onSelect={() => {
                                setDisconnectTarget(account);
                              }}
                              tone="destructive"
                            >
                              Disconnect account
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    }
                    title={accountLabel}
                  >
                    {needsReconnect ? "Reconnect needed" : "Connected"}
                  </SettingsRow>
                  {accessOpen && (
                    <Surface aria-label="Account access" variant="detail">
                      <div className="space-y-4">
                        {access.isPending && (
                          <output className="text-body-sm text-muted-fg">
                            Checking account access…
                          </output>
                        )}
                        {access.isError && (
                          <div className="flex flex-wrap items-center gap-2">
                            <Text size="sm" tone="muted">
                              Could not check account access. Reconnect if the
                              problem persists.
                            </Text>
                            <Button
                              onClick={() => {
                                void access.refetch();
                              }}
                              size="xs"
                              type="button"
                              variant="secondary"
                            >
                              Retry
                            </Button>
                          </div>
                        )}
                        {access.data !== undefined && (
                          <>
                            {access.data.workspaces !== null && (
                              <section className="space-y-1">
                                <Text as="h3" size="sm" weight="medium">
                                  Authorized workspaces
                                </Text>
                                {access.data.workspaces.length === 0 ? (
                                  <Text as="p" size="sm" tone="muted">
                                    This connection has no authorized
                                    workspaces.
                                  </Text>
                                ) : (
                                  <ul className="space-y-1">
                                    {access.data.workspaces.map(
                                      ({ id, name }) => (
                                        <li key={id}>
                                          <Text size="sm">{name}</Text>
                                        </li>
                                      )
                                    )}
                                  </ul>
                                )}
                              </section>
                            )}
                            {access.data.scopes.length > 0 && (
                              <section className="space-y-1">
                                <Text as="h3" size="sm" weight="medium">
                                  Granted permissions
                                </Text>
                                <ul className="space-y-1">
                                  {access.data.scopes.map((scope) => (
                                    <li className="break-all" key={scope}>
                                      <Text size="sm" tone="muted">
                                        {scope}
                                      </Text>
                                    </li>
                                  ))}
                                </ul>
                              </section>
                            )}
                            {access.data.scopes.length === 0 &&
                              access.data.workspaces === null && (
                                <Text as="p" size="sm" tone="muted">
                                  The connected service did not provide a
                                  permission list.
                                </Text>
                              )}
                          </>
                        )}
                      </div>
                    </Surface>
                  )}
                </div>
              );
            })
          )}
        </SettingsRows>
        {unavailable && connector.accounts.length > 0 && (
          <Text size="sm" tone="muted">
            Adding and reconnecting accounts is currently unavailable. You can
            still disconnect an account.
          </Text>
        )}
      </SettingsSection>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !disconnectMutation.isPending) {
            setDisconnectTarget(null);
          }
        }}
        open={disconnectTarget !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect account?</AlertDialogTitle>
            <AlertDialogDescription>
              Disconnect{" "}
              {disconnectTarget
                ? getAccountLabel(disconnectTarget)
                : "this account"}{" "}
              from {connector.displayName} in Quieter? Any action that uses this
              account will pause. After reconnecting, open each affected action
              in its mailbox settings, replace the account mention, and review
              it before activating it again.
            </AlertDialogDescription>
            <Text size="sm" tone="muted">
              To remove the outside grant as well, revoke quieter in your{" "}
              {connector.displayName} account settings.
            </Text>
          </AlertDialogHeader>
          <AlertDialogBody>
            {dependencies.isPending && (
              <output className="text-body-sm text-muted-fg">
                Checking saved Actions…
              </output>
            )}
            {dependencies.isError && (
              <div className="flex flex-wrap items-center gap-2">
                <Text as="p" size="sm" tone="muted">
                  Could not check which Actions use this account.
                </Text>
                <Button
                  onClick={() => {
                    void dependencies.refetch();
                  }}
                  size="xs"
                  type="button"
                  variant="secondary"
                >
                  Retry
                </Button>
              </div>
            )}
            {dependencies.data !== undefined &&
              dependencies.data.length > 0 && (
                <div className="space-y-2">
                  <Text as="p" size="sm">
                    Actions using this account
                  </Text>
                  <ul className="space-y-1">
                    {dependencies.data.map(({ emailAddress, mailboxId }) => (
                      <li key={mailboxId}>
                        <LinkButton
                          onClick={() => {
                            setDisconnectTarget(null);
                          }}
                          search={{
                            mailbox: "inbox",
                            mailboxId,
                            view: "actions",
                          }}
                          size="sm"
                          to="/"
                          variant="secondary"
                        >
                          {emailAddress}
                        </LinkButton>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            {dependencies.data?.length === 0 && (
              <Text as="p" size="sm" tone="muted">
                No saved Actions use this account.
              </Text>
            )}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCloseButton disabled={disconnectMutation.isPending}>
              Cancel
            </AlertDialogCloseButton>
            <Button
              disabled={disconnectMutation.isPending || dependencies.isPending}
              onClick={() => {
                if (disconnectTarget) {
                  disconnectMutation.mutate({
                    connectionId: disconnectTarget.id,
                    provider: connector.provider,
                  });
                }
              }}
              size="sm"
              type="button"
              variant="destructive"
            >
              {disconnectMutation.isPending && (
                <Icon aria-hidden animation="spin" icon={Loading03Icon} />
              )}
              Disconnect account
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export const ConnectorsSettingsPanel = () => {
  const navigate = useNavigate();
  const { connectorProvider, organizationId } = useSettingsLocation();
  const { data, error, isError, isLoading, refetch } = useQuery(
    connectorsQueryOptions()
  );
  const [search, setSearch] = useState("");
  const connectors = data?.connectors ?? [];
  const matches = searchConnectors(connectors, search);
  const selectedConnector = connectors.find(
    (connector) => connector.provider === connectorProvider
  );
  const connected = matches.filter(
    (connector) => connector.accounts.length > 0
  );
  const available = matches.filter(
    (connector) => connector.accounts.length === 0 && connector.isConfigured
  );
  const unavailable = matches.filter(
    (connector) => connector.accounts.length === 0 && !connector.isConfigured
  );

  return (
    <div className="space-y-6">
      {!selectedConnector && (
        <SettingsPageHeader title="Connected apps">
          Manage the apps you use with Quieter. Your connected accounts are
          private to you.
        </SettingsPageHeader>
      )}
      {!selectedConnector && connectors.length > 0 && (
        <InputGroup>
          <InputAddon aria-hidden className="ms-3 flex shrink-0 items-center">
            <Icon icon={Search01Icon} size={14} tone="muted" />
          </InputAddon>
          <Input
            aria-label="Search apps"
            autoComplete="off"
            chrome="attached"
            onChange={(event) => {
              setSearch(event.currentTarget.value);
            }}
            onKeyDown={(event) => {
              if (
                event.key === "Escape" &&
                search &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                event.stopPropagation();
                setSearch("");
              }
            }}
            placeholder="Search apps"
            type="search"
            value={search}
          />
        </InputGroup>
      )}
      {isError && (
        <SettingsErrorState
          message={error.message || "Could not load connected apps."}
          onRetry={() => {
            runDetached(async () => {
              await refetch();
            });
          }}
        />
      )}
      {isLoading && connectors.length === 0 && (
        <SettingsRowsLoading label="Loading connected apps" />
      )}
      {selectedConnector ? (
        <ConnectorDetail
          connector={selectedConnector}
          key={selectedConnector.provider}
        />
      ) : (
        [
          { connectors: connected, title: "Connected" },
          { connectors: available, title: "Available" },
          { connectors: unavailable, title: "Unavailable" },
        ].map(
          (group) =>
            group.connectors.length > 0 && (
              <SettingsSection key={group.title} title={group.title}>
                <SettingsRows>
                  {group.connectors.map((connector) => {
                    let description = connector.isConfigured
                      ? connector.description
                      : "Connecting accounts is currently unavailable.";
                    if (connector.accounts.length > 0) {
                      description = connector.accounts.some(
                        (account) => account.status !== "connected"
                      )
                        ? "Reconnect needed"
                        : `${connector.accounts.length} ${connector.accounts.length === 1 ? "account" : "accounts"} connected`;
                    }
                    return (
                      <SettingsNavigationRow
                        description={description}
                        icon={<ConnectorIcon provider={connector.provider} />}
                        key={connector.provider}
                        onClick={() => {
                          void navigate({
                            search: openSettings({
                              ...settingsDestination(
                                { tab: "connectors" },
                                organizationId
                              ),
                              connectorProvider: connector.provider,
                            }),
                            to: ".",
                          });
                        }}
                        title={connector.displayName}
                      />
                    );
                  })}
                </SettingsRows>
              </SettingsSection>
            )
        )
      )}
      {!selectedConnector && connectors.length > 0 && matches.length === 0 && (
        <output className="block text-body-sm wrap-anywhere text-muted-fg">
          No apps match “{search.trim()}”.
        </output>
      )}
      {!isLoading && !isError && connectors.length === 0 && (
        <SettingsRows>
          <SettingsRow title="No apps available">
            Connected apps will appear here when they are available.
          </SettingsRow>
        </SettingsRows>
      )}
    </div>
  );
};
