import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { mobileAPIOrigin } from "./session";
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
import type { OpenWebSettings } from "./settings-details";
import { formatPlan, personalSections, teamSections } from "./settings-model";
import type { SettingsPage } from "./settings-model";
import { Icon, IconButton, useColors } from "./ui";

const openWeb: OpenWebSettings = (section) => {
  const url = new URL("/settings", mobileAPIOrigin);
  for (const [key, value] of Object.entries(section)) {
    url.searchParams.set(key, value);
  }
  const launch = async () => {
    try {
      await Linking.openURL(url.href);
    } catch {
      Alert.alert("Could not open Settings", "Please try again.");
    }
  };
  void launch();
};

type SettingsProps = {
  client: MobileClient;
  mailboxId: string;
  organizationId: string;
  onBack: () => void;
  signOut: () => Promise<void>;
};

export const Settings = ({
  client,
  mailboxId,
  organizationId,
  onBack,
  signOut,
}: SettingsProps) => {
  const colors = useColors();
  const scheme = useColorScheme();
  const [page, setPage] = useState<SettingsPage>();
  const [search, setSearch] = useState("");
  const [switching, setSwitching] = useState(false);
  const [teamId, setTeamId] = useState(organizationId);
  const account = useQuery(
    client.orpc.onboarding.getState.queryOptions({ input: undefined })
  );
  const billing = useQuery(client.orpc.billing.overview.queryOptions());
  const mailboxes = useQuery(
    client.orpc.mail.listMailboxes.queryOptions({
      enabled: page?.kind === "mailbox" || page?.id === "mailboxes",
    })
  );
  const profile = account.data;
  const teams = account.data?.organizations ?? [];
  const team = teams.find((item) => item.id === teamId) ?? teams.at(0);
  const canManage = team?.role
    .split(",")
    .some((role) => ["owner", "admin"].includes(role.trim().toLowerCase()));
  const available = teamSections.filter(
    (section) => section.id !== "suppressions" || canManage === true
  );
  const teamMailboxes =
    mailboxes.data?.groups
      .filter((group) => group.organizationId === team?.id)
      .flatMap((group) =>
        group.mailboxes.filter((item) => item.provider !== "api")
      ) ?? [];
  const selectedMailbox =
    page?.kind === "mailbox"
      ? teamMailboxes.find((item) => item.id === page.mailboxId)
      : undefined;

  const back = useCallback(() => {
    if (page?.kind === "mailbox") {
      setPage({ id: "mailboxes", kind: "team", teamId: page.teamId });
    } else if (page) {
      setPage(undefined);
    } else {
      onBack();
    }
  }, [onBack, page]);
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
      "account profile security passkeys sign out",
      profile?.name,
      profile?.email,
    ].join(" ")
  );
  const personal = personalSections.filter((item) =>
    matches(`${item.label} ${item.terms}`)
  );
  const teamResults = available.filter((item) =>
    matches([team?.name, item.label, item.terms].join(" "))
  );
  let title = "Settings";
  if (page?.kind === "personal") {
    title =
      personalSections.find((item) => item.id === page.id)?.label ?? "Account";
  }
  if (page?.kind === "team") {
    title = teamSections.find((item) => item.id === page.id)?.label ?? "Team";
  }
  if (page?.kind === "mailbox") {
    title = "Mailbox";
  }
  const values: Record<string, string | undefined> = {
    appearance: scheme === "dark" ? "Dark" : "Light",
    billing: billing.data ? formatPlan(billing.data.account) : undefined,
  };
  const displayName = profile?.name || "Account";
  const accountError = account.isError || account.data === null;
  let teamContent;
  if (page && page.kind !== "personal") {
    if (!team || page.teamId !== team.id || accountError) {
      teamContent = <SettingsStatus title="This team is no longer available" />;
    } else if (page.kind === "mailbox") {
      teamContent = selectedMailbox ? (
        <MailboxSettings mailbox={selectedMailbox} openWeb={openWeb} />
      ) : (
        <SettingsStatus title="This mailbox is no longer available" />
      );
    } else if (page.id === "mailboxes") {
      teamContent = (
        <>
          {mailboxes.data ? (
            <SettingsGroup>
              {teamMailboxes.length === 0 && (
                <SettingsRow label="No connected mailboxes" />
              )}
              {teamMailboxes.map((item) => (
                <SettingsRow
                  label={item.displayName || item.emailAddress}
                  subtitle={item.displayName ? item.emailAddress : undefined}
                  key={item.id}
                  icon="Inbox"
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
          <SettingsGroup>
            <SettingsRow
              label="Manage mailboxes on the web"
              external
              onPress={() => {
                openWeb({ organizationId: team.id, tab: "mailboxes" });
              }}
            />
          </SettingsGroup>
        </>
      );
    } else {
      teamContent = (
        <TeamSettings
          team={team}
          id={page.id}
          client={client}
          label={title}
          openWeb={openWeb}
        />
      );
    }
  }
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <IconButton name="ChevronLeft" label="Back" onPress={back} />
        <View className="flex-1">
          {page && (
            <SettingsText muted>
              {page.kind === "personal" ? "Personal" : team?.name}
            </SettingsText>
          )}
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
          >
            {title}
          </Text>
        </View>
      </View>
      <ScrollView
        key={title}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
      >
        {!page && (
          <>
            <SettingsSearchField
              label="Search settings"
              value={search}
              onChange={setSearch}
            />
            {showAccount && (
              <SettingsGroup>
                <SettingsRow
                  avatar={displayName.slice(0, 1).toUpperCase()}
                  label={displayName}
                  strong
                  subtitle={profile?.email}
                  onPress={() => {
                    setPage({ id: "account", kind: "personal" });
                  }}
                />
              </SettingsGroup>
            )}
            {personal.length > 0 && (
              <SettingsGroup title={query ? "Personal" : undefined}>
                {personal.map((item) => (
                  <SettingsRow
                    key={item.id}
                    icon={item.icon}
                    label={item.label}
                    value={values[item.id]}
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
              <>
                <View style={styles.team}>
                  <View className="flex-1">
                    <SettingsText strong>{team.name}</SettingsText>
                    <SettingsText muted>Team, {team.role}</SettingsText>
                  </View>
                  {teams.length > 1 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Switch team"
                      onPress={() => {
                        setSwitching(true);
                      }}
                      style={({ pressed }) => [
                        styles.switchButton,
                        {
                          backgroundColor: pressed
                            ? colors.active
                            : colors.control,
                        },
                      ]}
                    >
                      <SettingsText>Switch</SettingsText>
                      <Icon name="ChevronDown" size={16} />
                    </Pressable>
                  )}
                </View>
                {teamResults.length > 0 && (
                  <SettingsGroup>
                    {teamResults.map((item) => {
                      const { id } = item;
                      const external =
                        id === "members" ||
                        id === "delivery" ||
                        id === "api-keys" ||
                        id === "suppressions";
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
              </>
            )}
            {!team && !accountError && !account.isPending && !query && (
              <SettingsGroup title="Team">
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
                  {teams.map((item) => (
                    <SettingsRow
                      key={item.id}
                      label={item.name}
                      subtitle={item.role}
                      checked={item.id === team?.id}
                      onPress={() => {
                        setTeamId(item.id);
                        setSwitching(false);
                      }}
                    />
                  ))}
                </SettingsGroup>
              </SettingsSheet>
            )}
          </>
        )}
        {page?.kind === "personal" && (
          <>
            {page.id === "account" && (
              <AccountSettings
                user={profile}
                signOut={signOut}
                openWeb={openWeb}
              />
            )}
            {page.id === "billing" && (
              <BillingSettings
                account={billing.data?.account}
                busy={billing.isPending}
                retry={() => {
                  void billing.refetch();
                }}
                openWeb={openWeb}
              />
            )}
            {page.id === "overview" && <PreferredSettings client={client} />}
            {page.id === "appearance" && (
              <AppearanceSettings openWeb={openWeb} />
            )}
            {page.id === "ai" && (
              <MemorySettings client={client} openWeb={openWeb} />
            )}
            {page.id === "connectors" && (
              <ConnectedAppSettings client={client} openWeb={openWeb} />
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
    gap: 14,
    paddingBottom: 24,
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 50,
    paddingLeft: 8,
    paddingRight: 20,
  },
  root: { flex: 1 },
  switchButton: {
    alignItems: "center",
    borderRadius: 14,
    flexDirection: "row",
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  team: {
    alignItems: "center",
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 4,
    paddingTop: 14,
  },
  title: { fontSize: 17, fontWeight: "600", lineHeight: 22 },
});
