"use client";

import { mailFeatures, selfHosted } from "@quieter/app/env";
import {
  canUpdateSettingsTeam,
  fullOrganizationQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import {
  canAccessMailboxSettingsSection,
  canAccessTeamSettingsView,
  supportsSettingsTab,
  supportsTeamSettingsView,
  settingsDestinationSearch,
  supportsBrowserSettings,
} from "@quieter/app/features/settings/domain/settings-destination";
import {
  groupSettingsEntries,
  matchSettingsEntries,
  SETTINGS_SEARCH_ENTRIES,
} from "@quieter/app/features/settings/domain/settings-search";
import type {
  SettingsPageEntry,
  SettingsSearchEntry,
} from "@quieter/app/features/settings/domain/settings-search";
import { authClient } from "@quieter/app/lib/auth";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { Button } from "@quieter/ui/button";
import { Input } from "@quieter/ui/input";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { HistoryState } from "@tanstack/react-router";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

import {
  consoleAccess,
  isConsoleSetting,
} from "../../console/domain/console-access";
import { SettingsSearchResults } from "./settings-search-results";

export const SettingsSearch = ({
  children,
  onSelect,
  scope,
}: {
  children: (search: {
    clear: () => void;
    input: ReactNode;
    results: ReactNode;
    searching: boolean;
  }) => ReactNode;
  onSelect: (openResult: () => void) => void;
  scope: string;
}) => {
  const { organizationView } = settingsRouteApi.useSearch();
  const searchScope = `${scope}:${organizationView}`;
  const [previousSearchScope, setPreviousSearchScope] = useState(searchScope);
  const [query, setQuery] = useState("");
  const [includeOtherTeams, setIncludeOtherTeams] = useState(false);
  const resultsId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLElement>(null);
  const navigate = useNavigate({ from: "/settings" });
  const { teamId, organizations } = useSettingsTeam();
  const { data } = useQuery(mailboxesQueryOptions());
  const userId = authClient.useSession().data?.user.id;
  if (previousSearchScope !== searchScope) {
    setPreviousSearchScope(searchScope);
    setQuery("");
    setIncludeOtherTeams(false);
  }
  const teams = organizations.filter(
    (team) => includeOtherTeams || team.id === teamId
  );
  const searching = query.trim().length > 0;
  const teamDetails = useQueries({
    queries: teams.map(({ id }) => ({
      ...fullOrganizationQueryOptions(id),
      enabled: searching,
    })),
  });
  const entries = searching
    ? SETTINGS_SEARCH_ENTRIES.flatMap((entry): SettingsSearchEntry[] => {
        if (entry.scope === "personal") {
          if (
            !supportsSettingsTab(entry.tab) ||
            (selfHosted &&
              entry.control === "cookie-and-analytics-preferences") ||
            (!mailFeatures.deferredDelivery && entry.control === "undo-send") ||
            (!mailFeatures.managed &&
              (entry.control === "workspace" ||
                entry.control === "workspace-shortcut"))
          ) {
            return [];
          }
          return "webOnly" in entry &&
            entry.webOnly === true &&
            !supportsBrowserSettings()
            ? []
            : [entry];
        }
        if (entry.scope === "team") {
          if (!supportsTeamSettingsView(entry.organizationView)) {
            return [];
          }
          const requiresAdmin = isConsoleSetting(entry.organizationView)
            ? consoleAccess[entry.organizationView] === "admin"
            : !canAccessTeamSettingsView(entry.organizationView, false);
          return teams.flatMap((team, index) => {
            const details = teamDetails[index];
            const member = details?.data?.members.find(
              (item) => item.userId === userId
            );
            if (
              requiresAdmin &&
              !(details?.isSuccess && canUpdateSettingsTeam(member?.role))
            ) {
              return [];
            }
            return [
              {
                ...entry,
                id: `${entry.id}-${team.id}`,
                organizationId: team.id,
                teamName: team.name,
              },
            ];
          });
        }
        return (data?.groups ?? []).flatMap((group) =>
          group.mailboxes.flatMap((mailbox) => {
            const accessible =
              teams.some((team) => team.id === mailbox.organizationId) &&
              canAccessMailboxSettingsSection(mailbox, entry.section);
            if (!accessible) {
              return [];
            }
            return [
              {
                ...entry,
                description: mailbox.displayName || mailbox.emailAddress,
                id: `${entry.id}-${mailbox.id}`,
                keywords: `${entry.keywords} ${mailbox.emailAddress}`,
                mailboxId: mailbox.id,
                organizationId: mailbox.organizationId,
                teamName: group.name,
              },
            ];
          })
        );
      })
    : [];
  const results = matchSettingsEntries(query, {
    entries,
    includeDevelopment: isDemoModeAvailable(),
  });
  const clear = () => {
    setQuery("");
    setIncludeOtherTeams(false);
  };
  const open = (entry: SettingsPageEntry) => {
    clear();
    onSelect(() => {
      if (isConsoleSetting(entry.organizationView)) {
        void navigate({
          search: {
            organizationId: entry.organizationId,
            view: entry.organizationView,
          },
          to: "/console",
        });
        return;
      }
      const state: HistoryState & { settingsSearchId: string } = {
        settingsSearchId: crypto.randomUUID(),
      };
      void navigate({
        search: (previous) => ({
          ...previous,
          ...settingsDestinationSearch(entry, teamId),
        }),
        state,
        to: ".",
      });
    });
  };
  const input = (
    <Input
      aria-controls={searching ? resultsId : undefined}
      aria-label="Search settings"
      ref={inputRef}
      size="sm"
      placeholder="Search settings"
      type="search"
      autoComplete="off"
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || !searching) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          clear();
          return;
        }
        if (event.key === "Enter" || event.key === "ArrowDown") {
          event.preventDefault();
          const first = groupSettingsEntries(results).at(0)?.entries.at(0);
          if (event.key === "Enter" && first && first.control === undefined) {
            open(first);
            return;
          }
          resultsRef.current
            ?.querySelector<HTMLElement>("button:not(:disabled), a[href]")
            ?.focus();
        }
      }}
    />
  );
  const resultContent = searching ? (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape bubbles here from the controls inside.
    <section
      aria-label="Search results"
      className="space-y-6"
      id={resultsId}
      ref={resultsRef}
      onKeyDown={(event) => {
        // Menus opened from a result render outside it and handle Escape themselves.
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          event.target instanceof Node &&
          event.currentTarget.contains(event.target)
        ) {
          event.preventDefault();
          event.stopPropagation();
          clear();
          inputRef.current?.focus();
        }
      }}
    >
      <SettingsSearchResults
        entries={results}
        query={query.trim()}
        onOpen={open}
        footer={
          organizations.length > 1 ? (
            <Button
              className="-ml-2.5"
              size="sm"
              variant="ghost"
              onClick={() => {
                setIncludeOtherTeams(!includeOtherTeams);
              }}
            >
              {includeOtherTeams
                ? "Search only the current team"
                : "Search your other teams too"}
            </Button>
          ) : null
        }
      />
    </section>
  ) : null;
  return <>{children({ clear, input, results: resultContent, searching })}</>;
};
