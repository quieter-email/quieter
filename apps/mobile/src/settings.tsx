import { consoleAccess } from "@quieter/mail/workspace";
import { Text, Icon, IconButton, useColors } from "@quieter/ui-native";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { ProfileAvatar } from "./profile-avatar";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSearchField,
  SettingsSheet,
  SettingsStatus,
  SettingsText,
} from "./settings-components";
import {
  AccountSettings,
  AppearanceSettings,
  BillingSettings,
  ConnectedAppSettings,
  MailboxSettings,
  MemorySettings,
  PreferredSettings,
  TeamSettings,
} from "./settings-details";
import { openWeb } from "./settings-links";
import {
  consoleSections,
  personalSections,
  teamSections,
} from "./settings-model";
import type { SettingsPage } from "./settings-model";

type SettingsProps = {
  client: MobileClient;
  mailboxId: string;
  organizationId: string;
  onBack: () => void;
  signOut: () => Promise<void>;
  initialBilling?: boolean;
};

export const Settings = ({
  client,
  mailboxId,
  organizationId,
  onBack,
  signOut,
  initialBilling = false,
}: SettingsProps) => {
  const colors = useColors();
  const [page, setPage] = useState<SettingsPage | undefined>(
    initialBilling ? { id: "billing", kind: "personal" } : undefined
  );
  const [search, setSearch] = useState("");
  const [switching, setSwitching] = useState(false);
  const [teamId, setTeamId] = useState(organizationId);
  const account = useQuery(
    client.orpc.onboarding.getState.queryOptions({ input: undefined })
  );
  const pictures = useQuery(
    client.orpc.profilePictures.list.queryOptions({ enabled: !page })
  );
  const billing = useQuery(
    client.orpc.billing.overview.queryOptions({
      enabled: page?.kind === "personal" && page.id === "billing",
      meta: { clearOnAccessLoss: true },
    })
  );
  const mailboxes = useQuery(
    client.orpc.mail.listMailboxes.queryOptions({
      enabled: page?.kind === "mailbox" || page?.id === "mailboxes",
      meta: { clearOnAccessLoss: true },
    })
  );
  const profile = account.data;
  const teams = account.data?.organizations ?? [];
  const team = teams.find((item) => item.id === teamId) ?? teams.at(0);
  const canManage =
    team?.role
      .split(",")
      .some((role) => ["owner", "admin"].includes(role.trim().toLowerCase())) ??
    false;
  const available = teamSections.filter(
    (section) => section.id !== "agent-inboxes" || canManage
  );
  const consoleLinks = consoleSections.filter(
    ({ id }) => canManage || consoleAccess[id] === "member"
  );
  const teamMailboxes = (mailboxes.isSuccess ? mailboxes.data.groups : [])
    .filter((group) => group.organizationId === team?.id)
    .flatMap((group) =>
      group.mailboxes.filter((item) => item.provider !== "api")
    );
  const selectedMailbox =
    page?.kind === "mailbox"
      ? teamMailboxes.find((item) => item.id === page.mailboxId)
      : undefined;

  const back = useCallback(() => {
    if (page?.kind === "mailbox") {
      setPage({ id: "mailboxes", kind: "team", teamId: page.teamId });
    } else if (page?.kind === "team" && page.id === "domains") {
      setPage({ id: "console", kind: "team", teamId: page.teamId });
    } else if (page && !initialBilling) {
      setPage(undefined);
    } else {
      onBack();
    }
  }, [initialBilling, onBack, page]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (!page) {
          return false;
        }
        back();
        return true;
      }
    );
    return () => {
      subscription.remove();
    };
  }, [back, page]);
  const query = search.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(query);
  const showAccount = matches(
    [
      "account profile picture avatar photo security passkeys sign out",
      profile?.name,
      profile?.email,
    ].join(" ")
  );
  const personal = personalSections.filter((item) =>
    matches(`${item.label} ${item.terms}`)
  );
  const teamResults = available.filter(
    (item) =>
      matches([team?.name, item.label, item.terms].join(" ")) ||
      (item.id === "console" &&
        consoleLinks.some((link) => matches(`${link.label} ${link.terms}`))) ||
      (item.id === "overview" &&
        canManage &&
        matches("team picture photo avatar"))
  );
  let title = "Settings";
  if (page?.kind === "personal") {
    title =
      personalSections.find((item) => item.id === page.id)?.label ?? "Account";
  }
  if (page?.kind === "team") {
    title =
      teamSections.find((item) => item.id === page.id)?.label ?? "Domains";
  }
  if (page?.kind === "mailbox") {
    title = "Mailbox";
  }
  const displayName = profile?.name || "Account";
  const accountError = account.isError || account.data === null;
  let teamContent;
  if (page && page.kind !== "personal") {
    if (!team || page.teamId !== team.id || accountError) {
      teamContent = <SettingsStatus title="This team is no longer available" />;
    } else if (page.kind === "mailbox" || page.id === "mailboxes") {
      teamContent = (
        <>
          {mailboxes.isSuccess ? (
            page.kind === "team" && (
              <SettingsGroup title={team.name}>
                {teamMailboxes.length === 0 && (
                  <SettingsRow label="No connected mailboxes" />
                )}
                {teamMailboxes.map((item) => (
                  <SettingsRow
                    label={item.displayName || item.emailAddress}
                    subtitle={item.displayName ? item.emailAddress : undefined}
                    key={item.id}
                    avatar={
                      <ProfileAvatar
                        client={client}
                        label={item.displayName || item.emailAddress}
                        mailboxId={item.id}
                        pictureId={item.pictureId}
                        muted={false}
                      />
                    }
                    value={item.id === mailboxId ? "Active" : undefined}
                    onPress={() => {
                      setPage({
                        kind: "mailbox",
                        mailboxId: item.id,
                        teamId: team.id,
                      });
                    }}
                  />
                ))}
              </SettingsGroup>
            )
          ) : (
            <SettingsStatus
              busy={mailboxes.isPending}
              title={
                mailboxes.isPending
                  ? "Loading mailboxes"
                  : "Could not load mailboxes"
              }
              retry={
                mailboxes.isError
                  ? () => {
                      void mailboxes.refetch();
                    }
                  : undefined
              }
            />
          )}
          {selectedMailbox && (
            <View key={selectedMailbox.id} style={styles.details}>
              <Text
                accessibilityRole="header"
                style={[styles.mailboxName, { color: colors.text }]}
              >
                {selectedMailbox.displayName || selectedMailbox.emailAddress}
              </Text>
              <MailboxSettings client={client} mailbox={selectedMailbox} />
            </View>
          )}
          {page.kind === "mailbox" &&
            mailboxes.isSuccess &&
            !selectedMailbox && (
              <SettingsStatus title="This mailbox is no longer available" />
            )}
          {page.kind === "team" && (
            <SettingsRow
              label="Mailbox defaults"
              external
              onPress={() => {
                openWeb({
                  organizationId: team.id,
                  organizationView: "mailbox-defaults",
                  tab: "organization",
                });
              }}
            />
          )}
          {page.kind === "team" && (
            <SettingsRow
              label="Manage mailboxes on the web"
              external
              onPress={() => {
                openWeb({ organizationId: team.id, tab: "mailboxes" });
              }}
            />
          )}
        </>
      );
    } else if (page.id === "console") {
      teamContent = (
        <SettingsGroup title="Transactional email" navigation>
          {consoleLinks.map(({ id, icon, label }) => (
            <SettingsRow
              key={id}
              icon={icon}
              label={label}
              external={id !== "domains"}
              onPress={() => {
                if (id === "domains") {
                  setPage({ id, kind: "team", teamId: team.id });
                } else {
                  openWeb({ organizationId: team.id, view: id });
                }
              }}
            />
          ))}
        </SettingsGroup>
      );
    } else if (page.id === "domains" && !canManage) {
      teamContent = (
        <SettingsStatus title="Only team admins and owners can manage domains" />
      );
    } else {
      teamContent = (
        <TeamSettings
          canManage={canManage}
          team={team}
          id={page.id}
          client={client}
          label={title}
        />
      );
    }
  }
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <IconButton name="ChevronLeft" label="Back" onPress={back} />
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: colors.text }]}
        >
          {title}
        </Text>
      </View>
      <ScrollView
        key={title}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, page && styles.detailPage]}
      >
        {page?.kind === "team" &&
          page.id !== "mailboxes" &&
          team?.id === page.teamId &&
          !accountError && <SettingsText muted>{team.name}</SettingsText>}
        {!page && (
          <>
            <SettingsSearchField
              label="Search settings"
              value={search}
              onChange={setSearch}
            />
            {showAccount && (
              <SettingsRow
                avatar={
                  <ProfileAvatar
                    label={displayName}
                    muted={false}
                    size={38}
                    client={client}
                    pictureId={pictures.data?.accountPictureId}
                  />
                }
                label={displayName}
                strong
                subtitle={profile?.email}
                onPress={() => {
                  setPage({ id: "account", kind: "personal" });
                }}
              />
            )}
            {personal.length > 0 && (
              <SettingsGroup title="Personal" navigation>
                {personal.map((item) => (
                  <SettingsRow
                    key={item.id}
                    icon={item.icon}
                    label={item.label}
                    onPress={() => {
                      setPage({ id: item.id, kind: "personal" });
                    }}
                  />
                ))}
              </SettingsGroup>
            )}
            {(account.isPending || accountError) && (
              <SettingsStatus
                busy={account.isPending}
                title={
                  account.isPending ? "Loading teams" : "Could not load teams"
                }
                retry={
                  accountError
                    ? () => {
                        void account.refetch();
                      }
                    : undefined
                }
              />
            )}
            {team && !accountError && (
              <View>
                <Pressable
                  accessibilityRole={teams.length > 1 ? "button" : "header"}
                  accessibilityLabel={
                    teams.length > 1
                      ? `Switch team, ${team.name}, ${team.role}`
                      : undefined
                  }
                  disabled={teams.length <= 1}
                  onPress={() => {
                    setSwitching(true);
                  }}
                  style={({ pressed }) => [
                    styles.team,
                    pressed && { backgroundColor: colors.active },
                  ]}
                >
                  <Text style={[styles.teamName, { color: colors.text }]}>
                    {team.name}
                  </Text>
                  {teams.length > 1 && (
                    <Icon name="ChevronDown" color={colors.muted} size={14} />
                  )}
                  <Text style={[styles.role, { color: colors.muted }]}>
                    {team.role}
                  </Text>
                </Pressable>
                {teamResults.length > 0 && (
                  <SettingsGroup navigation>
                    {teamResults.map((item) => {
                      const { id } = item;
                      const external =
                        id === "members" ||
                        id === "delivery" ||
                        id === "agent-inboxes";
                      return (
                        <SettingsRow
                          key={id}
                          label={item.label}
                          icon={item.icon}
                          external={external}
                          onPress={() => {
                            if (external) {
                              openWeb({
                                organizationId: team.id,
                                organizationView: id,
                                tab: "organization",
                              });
                            } else {
                              setPage({
                                id,
                                kind: "team",
                                teamId: team.id,
                              });
                            }
                          }}
                        />
                      );
                    })}
                  </SettingsGroup>
                )}
              </View>
            )}
            {!team && !accountError && !account.isPending && !query && (
              <SettingsGroup title="Team" navigation>
                <SettingsRow
                  label="Manage teams and invitations"
                  external
                  onPress={() => {
                    openWeb({ tab: "organization" });
                  }}
                />
              </SettingsGroup>
            )}
            {!showAccount &&
              personal.length === 0 &&
              (!team || teamResults.length === 0) &&
              !account.isPending && (
                <SettingsStatus title="No matching settings" />
              )}
            {switching && (
              <SettingsSheet
                title="Switch team"
                description="Your inbox will stay the same."
                onClose={() => {
                  setSwitching(false);
                }}
              >
                <SettingsGroup>
                  {teams.map((item) => {
                    const picture = pictures.data?.teams.find(
                      ({ organizationId: id }) => id === item.id
                    );
                    return (
                      <SettingsRow
                        key={item.id}
                        avatar={
                          <ProfileAvatar
                            label={item.name}
                            client={client}
                            muted={false}
                            pictureId={
                              picture?.pictureId ??
                              (picture?.solo === true
                                ? pictures.data?.accountPictureId
                                : null)
                            }
                          />
                        }
                        label={item.name}
                        subtitle={item.role}
                        checked={item.id === team?.id}
                        onPress={() => {
                          setTeamId(item.id);
                          setSwitching(false);
                        }}
                      />
                    );
                  })}
                </SettingsGroup>
              </SettingsSheet>
            )}
          </>
        )}
        {page?.kind === "personal" && (
          <>
            {page.id === "account" && (
              <AccountSettings
                client={client}
                user={profile}
                signOut={signOut}
              />
            )}
            {page.id === "billing" && (
              <BillingSettings
                account={billing.data?.account}
                busy={billing.isPending}
                retry={() => {
                  void billing.refetch();
                }}
              />
            )}
            {page.id === "overview" && <PreferredSettings client={client} />}
            {page.id === "appearance" && <AppearanceSettings />}
            {page.id === "ai" && <MemorySettings client={client} />}
            {page.id === "connectors" && (
              <ConnectedAppSettings client={client} />
            )}
          </>
        )}
        {teamContent}
      </ScrollView>
    </SafeAreaView>
  );
};
const styles = StyleSheet.create({
  content: {
    gap: 18,
    paddingBottom: 24,
    paddingHorizontal: 20,
    paddingTop: 8,
  },
  detailPage: { gap: 22, paddingTop: 22 },
  details: { gap: 14, paddingTop: 8 },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingLeft: 4,
    paddingRight: 20,
  },
  mailboxName: { fontSize: 19, fontWeight: "500", lineHeight: 26 },
  role: {
    fontSize: 13,
    marginLeft: "auto",
    maxWidth: "45%",
    textAlign: "right",
    textTransform: "capitalize",
  },
  root: { flex: 1 },
  team: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 8,
    minHeight: 44,
  },
  teamName: { flexShrink: 1, fontSize: 14, fontWeight: "500" },
  title: { flex: 1, fontSize: 20, fontWeight: "500", lineHeight: 26 },
});
