import { resolveWorkspace } from "@quieter/mail/workspace";
import { Avatar, Switch, Text, useColors } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { Alert, StyleSheet, useColorScheme, View } from "react-native";

import type { MobileClient } from "./data";
import { labelStyles, MailLabel, MailLabelPreference } from "./mail-label";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSheet,
  SettingsStatus,
} from "./settings-components";
import { openWeb } from "./settings-links";
import { formatCents, formatPlan } from "./settings-model";
import type {
  BillingAccount,
  PreferenceSheet,
  SettingsMailbox,
  SettingsTeam,
  SettingsUser,
} from "./settings-model";
import { PictureSettings } from "./settings-picture";

const displayError = (error: unknown) => {
  if (
    error instanceof Error &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 500 &&
    error.message.trim() !== ""
  ) {
    Alert.alert(error.message);
    return;
  }
  Alert.alert("Something went wrong", "Please try again.");
};

const weekDays = [
  { id: 0, label: "Sunday" },
  { id: 1, label: "Monday" },
  { id: 2, label: "Tuesday" },
  { id: 3, label: "Wednesday" },
  { id: 4, label: "Thursday" },
  { id: 5, label: "Friday" },
  { id: 6, label: "Saturday" },
] as const;

const timeFormats = [
  { id: "12h", label: "12-hour" },
  { id: "24h", label: "24-hour" },
] as const;
const workspaces = { console: "Console", mail: "Mail" };
const preferenceTitles = {
  "default-mailbox": "Default mailbox",
  "start-of-week": "Start of week",
  "time-format": "Time format",
  workspace: "Open on startup",
};

export const PreferredSettings = ({ client }: { client: MobileClient }) => {
  const [sheet, setSheet] = useState<PreferenceSheet>();
  const options = client.orpc.accountPreferences.get.queryOptions();
  const mailboxOptions = client.orpc.mail.listMailboxes.queryOptions({
    meta: { clearOnAccessLoss: true },
  });
  const preferences = useQuery(options);
  const mailboxes = useQuery(mailboxOptions);
  const update = useMutation(
    client.orpc.accountPreferences.update.mutationOptions({
      onError: displayError,
      onSuccess: (next) => {
        client.queryClient.setQueryData(options.queryKey, next);
        setSheet(undefined);
      },
    })
  );
  const defaultMailboxUpdate = useMutation(
    client.orpc.mail.setDefaultMailbox.mutationOptions({
      onError: displayError,
      onSuccess: async () => {
        setSheet(undefined);
        await client.queryClient.invalidateQueries({
          queryKey: mailboxOptions.queryKey,
        });
      },
    })
  );
  const defaultMailboxId = mailboxes.data?.defaultMailboxId;
  const mailboxChoices =
    mailboxes.data?.groups.flatMap((group) =>
      group.mailboxes.filter((mailbox) => mailbox.provider !== "api")
    ) ?? [];
  const defaultMailbox = mailboxChoices.find(
    (mailbox) => mailbox.id === defaultMailboxId
  );
  const { data } = preferences;
  const workspace =
    data?.defaultWorkspace ||
    (mailboxes.isSuccess
      ? resolveWorkspace({ groups: mailboxes.data.groups, preference: null })
      : undefined);
  return (
    <>
      <SettingsGroup title="Mail">
        <SettingsRow
          disabled={
            mailboxes.data === undefined || defaultMailboxUpdate.isPending
          }
          label="Default mailbox"
          onPress={() => {
            setSheet("default-mailbox");
          }}
          value={
            defaultMailbox?.displayName ||
            defaultMailbox?.emailAddress ||
            (mailboxes.isSuccess ? "All inboxes" : undefined)
          }
        />
        {mailboxes.isError && (
          <SettingsStatus
            title="Could not load mailboxes"
            retry={() => {
              void mailboxes.refetch();
            }}
          />
        )}
      </SettingsGroup>
      {data ? (
        <>
          <SettingsGroup title="Workspace">
            <SettingsRow
              label="Open on startup"
              subtitle="On web and desktop. This app opens Mail."
              disabled={!workspace || update.isPending}
              value={workspace ? workspaces[workspace] : undefined}
              onPress={() => {
                setSheet("workspace");
              }}
            />
            <SettingsRow
              label="Workspace shortcut"
              subtitle="Show Open Console above Settings in the Mail sidebar."
              end={
                <Switch
                  accessibilityLabel="Workspace shortcut"
                  disabled={update.isPending}
                  value={data.showWorkspaceShortcut}
                  onValueChange={(showWorkspaceShortcut) => {
                    update.mutate({ showWorkspaceShortcut });
                  }}
                />
              }
            />
          </SettingsGroup>
          <SettingsGroup title="Date and time">
            <SettingsRow
              label="Time format"
              value={
                timeFormats.find((format) => format.id === data.timeFormat)
                  ?.label
              }
              onPress={() => {
                setSheet("time-format");
              }}
            />
            <SettingsRow
              label="Start of week"
              value={
                weekDays.find((day) => day.id === data.weekStartsOn)?.label
              }
              onPress={() => {
                setSheet("start-of-week");
              }}
            />
          </SettingsGroup>
          <SettingsGroup title="Sending">
            <SettingsRow
              end={
                <Switch
                  accessibilityLabel="Undo Send"
                  disabled={update.isPending}
                  onValueChange={(undoSendEnabled) => {
                    update.mutate({ undoSendEnabled });
                  }}
                  value={data.undoSendEnabled}
                />
              }
              label="Undo Send"
              subtitle="Hold each message for 5 seconds so you can undo it. Scheduled messages are unaffected."
            />
          </SettingsGroup>
        </>
      ) : (
        <SettingsStatus
          busy={preferences.isPending}
          retry={
            preferences.isError
              ? () => {
                  void preferences.refetch();
                }
              : undefined
          }
          title={
            preferences.isPending
              ? "Loading preferences"
              : "Could not load preferences"
          }
        />
      )}
      {sheet && (
        <SettingsSheet
          onClose={() => {
            setSheet(undefined);
          }}
          title={preferenceTitles[sheet]}
        >
          <SettingsGroup>
            {sheet === "workspace" &&
              (["mail", "console"] as const).map((value) => (
                <SettingsRow
                  checked={workspace === value}
                  disabled={update.isPending}
                  key={value}
                  label={workspaces[value]}
                  onPress={() => {
                    update.mutate({ defaultWorkspace: value });
                  }}
                />
              ))}
            {sheet === "time-format" &&
              timeFormats.map((format) => (
                <SettingsRow
                  checked={data?.timeFormat === format.id}
                  disabled={data === undefined || update.isPending}
                  key={format.id}
                  label={format.label}
                  onPress={() => {
                    update.mutate({ timeFormat: format.id });
                  }}
                />
              ))}
            {sheet === "start-of-week" &&
              weekDays.map((day) => (
                <SettingsRow
                  checked={data?.weekStartsOn === day.id}
                  disabled={data === undefined || update.isPending}
                  key={day.id}
                  label={day.label}
                  onPress={() => {
                    update.mutate({ weekStartsOn: day.id });
                  }}
                />
              ))}
            {sheet === "default-mailbox" && (
              <>
                <SettingsRow
                  checked={defaultMailboxId === null}
                  disabled={
                    mailboxes.data === undefined ||
                    defaultMailboxUpdate.isPending
                  }
                  label="All inboxes"
                  onPress={() => {
                    defaultMailboxUpdate.mutate({ mailboxId: null });
                  }}
                />
                {mailboxChoices.map((mailbox) => (
                  <SettingsRow
                    checked={defaultMailboxId === mailbox.id}
                    disabled={defaultMailboxUpdate.isPending}
                    key={mailbox.id}
                    label={mailbox.displayName || mailbox.emailAddress}
                    subtitle={
                      mailbox.displayName ? mailbox.emailAddress : undefined
                    }
                    onPress={() => {
                      defaultMailboxUpdate.mutate({ mailboxId: mailbox.id });
                    }}
                  />
                ))}
              </>
            )}
          </SettingsGroup>
        </SettingsSheet>
      )}
    </>
  );
};

export const AccountSettings = ({
  client,
  user,
  signOut,
}: {
  client: MobileClient;
  user?: SettingsUser | null;
  signOut: () => Promise<void>;
}) => {
  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- Signing out disposes of the entire session query client.
  const logout = useMutation({ mutationFn: signOut, onError: displayError });
  return (
    <>
      {user && (
        <PictureSettings
          client={client}
          name={user.name || user.email}
          target={{ kind: "account" }}
        />
      )}
      {user && (
        <SettingsGroup>
          {user.name && <SettingsRow label="Name" subtitle={user.name} />}
          {user.email && (
            <SettingsRow label="Email address" subtitle={user.email} />
          )}
        </SettingsGroup>
      )}
      <SettingsGroup>
        <SettingsRow
          external
          label="Manage account on the web"
          subtitle="Edit your profile, manage passkeys or request your data."
          onPress={() => {
            openWeb({ tab: "account" });
          }}
        />
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow
          danger
          disabled={logout.isPending}
          icon="LogOut"
          label={logout.isPending ? "Signing out…" : "Sign out"}
          onPress={() => {
            logout.mutate();
          }}
        />
      </SettingsGroup>
    </>
  );
};

export const BillingSettings = ({
  account,
  busy,
  retry,
}: {
  account?: BillingAccount;
  busy: boolean;
  retry?: () => void;
}) =>
  account?.isAvailable === true ? (
    <>
      <SettingsGroup>
        <SettingsRow label="Plan" value={formatPlan(account)} />
        <SettingsRow
          external
          label="Manage billing on the web"
          onPress={() => {
            openWeb({ tab: "billing" });
          }}
        />
      </SettingsGroup>
      {account.usage && (
        <SettingsGroup title="Current usage">
          <SettingsRow
            label="Usage"
            value={formatCents(account.usage.costCents)}
          />
          {account.usage.remainingCreditCents !== null && (
            <SettingsRow
              label="Remaining included credit"
              value={formatCents(account.usage.remainingCreditCents)}
            />
          )}
        </SettingsGroup>
      )}
    </>
  ) : (
    <SettingsGroup>
      <SettingsStatus
        busy={busy}
        retry={busy ? undefined : retry}
        title={busy ? "Loading billing" : "Could not check your plan"}
      />
      <SettingsRow
        external
        label="Manage billing on the web"
        onPress={() => {
          openWeb({ tab: "billing" });
        }}
      />
    </SettingsGroup>
  );

export const AppearanceSettings = () => {
  const scheme = useColorScheme();
  const colors = useColors();
  const preference = useContext(MailLabelPreference);
  return (
    <>
      {preference && (
        <SettingsGroup title="Label style" navigation>
          {labelStyles.map(({ label, value }) => (
            <SettingsRow
              checked={preference.style === value}
              icon={value === "dot" ? "Circle" : "Tag"}
              key={value}
              label={label}
              onPress={() => {
                preference.select(value);
              }}
            />
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup title="Preview" navigation>
        <View style={previewStyles.message}>
          <Avatar label="Mara Chen" muted={false} />
          <View style={previewStyles.details}>
            <View style={previewStyles.heading}>
              <Text style={[previewStyles.sender, { color: colors.text }]}>
                Mara Chen
              </Text>
              <Text style={[previewStyles.time, { color: colors.muted }]}>
                9:18
              </Text>
            </View>
            <Text style={[previewStyles.subject, { color: colors.text }]}>
              Final cover and print run
            </Text>
            <MailLabel name="Print" color="cyan" />
          </View>
        </View>
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow
          label="Theme"
          subtitle="Follows this device’s appearance."
          value={scheme === "dark" ? "Dark" : "Light"}
        />
        <SettingsRow
          external
          label="Appearance on the web"
          onPress={() => {
            openWeb({ tab: "appearance" });
          }}
        />
      </SettingsGroup>
    </>
  );
};

const previewStyles = StyleSheet.create({
  details: { flex: 1, gap: 4 },
  heading: { alignItems: "center", flexDirection: "row", gap: 8 },
  message: { flexDirection: "row", gap: 12, paddingVertical: 12 },
  sender: { flex: 1, fontSize: 15, fontWeight: "600", lineHeight: 21 },
  subject: { fontSize: 14, lineHeight: 19 },
  time: { fontSize: 12, lineHeight: 17 },
});

export const MemorySettings = ({ client }: { client: MobileClient }) => {
  const memories = useQuery(
    client.orpc.ai.memories.queryOptions({ input: { limit: 20 } })
  );
  return (
    <>
      <SettingsGroup title="Saved memories">
        {memories.data ? (
          <>
            {memories.data.items.length === 0 && (
              <SettingsRow label="No saved memories" />
            )}
            {memories.data.items.map((memory) => (
              <SettingsRow
                key={memory.id}
                label={memory.summary || memory.content}
              />
            ))}
            {memories.data.nextCursor && (
              <SettingsRow label={`${memories.data.total} saved memories`} />
            )}
          </>
        ) : (
          <SettingsStatus
            busy={memories.isPending}
            retry={
              memories.isError
                ? () => {
                    void memories.refetch();
                  }
                : undefined
            }
            title={
              memories.isPending
                ? "Loading memories"
                : "Could not load memories"
            }
          />
        )}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow
          external
          label="Manage memories on the web"
          onPress={() => {
            openWeb({ tab: "ai" });
          }}
        />
      </SettingsGroup>
    </>
  );
};

export const ConnectedAppSettings = ({ client }: { client: MobileClient }) => {
  const connectors = useQuery(client.orpc.connectors.list.queryOptions());
  return (
    <SettingsGroup>
      {connectors.data ? (
        connectors.data.connectors.map((connector) => (
          <SettingsRow
            key={connector.provider}
            label={connector.displayName}
            subtitle={connector.accountEmail}
            value={
              {
                connected: "Connected",
                needs_reconnect: "Reconnect",
                not_connected: "Not connected",
              }[connector.status]
            }
          />
        ))
      ) : (
        <SettingsStatus
          busy={connectors.isPending}
          retry={
            connectors.isError
              ? () => {
                  void connectors.refetch();
                }
              : undefined
          }
          title={
            connectors.isPending
              ? "Loading apps"
              : "Could not load connected apps"
          }
        />
      )}
      <SettingsRow
        external
        label="Manage connected apps on the web"
        onPress={() => {
          openWeb({ tab: "connectors" });
        }}
      />
    </SettingsGroup>
  );
};

const accessLabels = {
  manager: "Manager",
  reader: "Reader",
  responder: "Responder",
};

export const MailboxSettings = ({
  client,
  mailbox,
}: {
  client: MobileClient;
  mailbox: SettingsMailbox;
}) => {
  const canEdit =
    mailbox.provider === "gmail" ||
    (mailbox.provider === "managed" && mailbox.grantRole === "manager");
  const destination = {
    mailboxId: mailbox.id,
    organizationId: mailbox.organizationId,
    tab: "mailboxes",
  } as const;
  const webhooks = useQuery(
    client.orpc.mail.listMailWebhooks.queryOptions({
      enabled: canEdit,
      input: { mailboxId: mailbox.id },
    })
  );
  return (
    <>
      {canEdit && (
        <PictureSettings
          client={client}
          name={mailbox.displayName || mailbox.emailAddress}
          target={{ kind: "mailbox", mailboxId: mailbox.id }}
        />
      )}
      <SettingsGroup>
        <SettingsRow label="Email address" subtitle={mailbox.emailAddress} />
        {mailbox.grantRole && (
          <SettingsRow
            label="Mail access"
            value={accessLabels[mailbox.grantRole]}
          />
        )}
        {(!mailbox.grantRole ||
          mailbox.connectionStatus === "needs_reconnect") && (
          <SettingsRow
            label="Connection"
            value={
              mailbox.connectionStatus === "needs_reconnect"
                ? "Needs to reconnect"
                : "Connected"
            }
          />
        )}
        {mailbox.divisionName && (
          <SettingsRow label="Division" value={mailbox.divisionName} />
        )}
      </SettingsGroup>
      {canEdit && webhooks.isSuccess && webhooks.data && (
        <SettingsGroup title="New mail notifications">
          {webhooks.data.map((hook) => (
            <SettingsRow
              key={hook.provider}
              label={hook.provider === "slack" ? "Slack" : "Discord"}
              value={hook.failed ? "Delivery failed" : "Connected"}
            />
          ))}
          <SettingsRow
            external
            label={
              webhooks.data.length
                ? "Manage notifications"
                : "Connect Slack or Discord"
            }
            subtitle="Choose which details to share with a channel."
            onPress={() => {
              openWeb({ ...destination, section: "new-mail-notifications" });
            }}
          />
        </SettingsGroup>
      )}
      {canEdit && webhooks.isError && (
        <SettingsStatus
          title="Could not load notifications"
          retry={() => {
            void webhooks.refetch();
          }}
        />
      )}
      {mailbox.provider === "managed" && (
        <SettingsRow
          label="Email apps"
          external
          onPress={() => {
            openWeb({ ...destination, section: "email-apps" });
          }}
        />
      )}
      {canEdit ? (
        <SettingsGroup navigation>
          <SettingsRow
            external
            label="Manage mailbox on the web"
            onPress={() => {
              openWeb(destination);
            }}
          />
        </SettingsGroup>
      ) : (
        <SettingsGroup>
          <SettingsRow
            label="Mailbox settings"
            subtitle="Ask a mailbox manager to make changes."
          />
        </SettingsGroup>
      )}
    </>
  );
};

export const TeamSettings = ({
  canManage,
  client,
  team,
  id,
  label,
}: {
  client: MobileClient;
  canManage: boolean;
  team: SettingsTeam;
  id: "divisions" | "domains" | "billing" | "overview";
  label: string;
}) => {
  const input = { organizationId: team.id };
  const divisions = useQuery(
    client.orpc.organization.listDivisions.queryOptions({
      enabled: id === "divisions",
      input,
    })
  );
  const domains = useQuery(
    client.orpc.mailDomains.list.queryOptions({
      enabled: id === "domains",
      input,
    })
  );
  const usage = useQuery(
    client.orpc.organizationMailUsage.overview.queryOptions({
      enabled: id === "billing",
      input,
    })
  );
  const active = { billing: usage, divisions, domains, overview: undefined }[
    id
  ];
  return (
    <>
      {id === "overview" && canManage && (
        <PictureSettings
          client={client}
          name={team.name}
          target={{ kind: "team", organizationId: team.id }}
        />
      )}
      {id === "overview" && (
        <SettingsGroup>
          <SettingsRow label="Team name" value={team.name} />
          <SettingsRow label="Your role" value={team.role} />
        </SettingsGroup>
      )}
      {active?.data === undefined && active && (
        <SettingsStatus
          busy={active.isPending}
          retry={
            active.isError
              ? () => {
                  void active.refetch();
                }
              : undefined
          }
          title={
            active.isPending
              ? `Loading ${label.toLowerCase()}`
              : `Could not load ${label.toLowerCase()}`
          }
        />
      )}
      {id === "divisions" && divisions.data && (
        <SettingsGroup>
          {divisions.data.divisions.length === 0 && (
            <SettingsRow label="No divisions" />
          )}
          {divisions.data.divisions.map((division) => (
            <SettingsRow
              key={division.id}
              label={division.name}
              subtitle={division.description}
              value={`${division.members.length} members`}
            />
          ))}
        </SettingsGroup>
      )}
      {id === "domains" && domains.data && (
        <SettingsGroup>
          {domains.data.domains.length === 0 && (
            <SettingsRow label="No domains" />
          )}
          {domains.data.domains.map((domain) => (
            <SettingsRow
              external
              key={domain.id}
              label={domain.domain}
              onPress={() => {
                openWeb({
                  domainId: domain.id,
                  organizationId: team.id,
                  view: "domains",
                });
              }}
            />
          ))}
        </SettingsGroup>
      )}
      {id === "billing" && usage.data && (
        <SettingsGroup>
          {usage.data.usage.managedUsageCostCents !== null && (
            <SettingsRow
              label="Mail usage"
              value={formatCents(usage.data.usage.managedUsageCostCents)}
            />
          )}
          {usage.data.remainingIncludedManagedUsageCents !== null && (
            <SettingsRow
              label="Remaining included usage"
              value={formatCents(usage.data.remainingIncludedManagedUsageCents)}
            />
          )}
          {!usage.data.hasAccess && <SettingsRow label="No mail plan" />}
        </SettingsGroup>
      )}
      <SettingsGroup>
        <SettingsRow
          external
          label={
            id === "overview"
              ? "Manage team on the web"
              : `Open ${label.toLowerCase()} on the web`
          }
          onPress={() => {
            if (id === "domains") {
              openWeb({ organizationId: team.id, view: id });
            } else {
              openWeb({
                organizationId: team.id,
                organizationView: id,
                tab: "organization",
              });
            }
          }}
        />
      </SettingsGroup>
    </>
  );
};
