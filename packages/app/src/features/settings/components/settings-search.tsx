"use client";

import {
  canUpdateSettingsTeam,
  fullOrganizationQueryOptions,
} from "@quieter/app/features/settings/components/organization-settings/domain";
import { SettingsPageHeader } from "@quieter/app/features/settings/components/settings-layout";
import { useSettingsTeam } from "@quieter/app/features/settings/components/use-settings-team";
import { isDemoModeAvailable } from "@quieter/app/features/settings/domain/demo-mode-setting";
import {
  canAccessMailboxSettingsSection,
  settingsDestinationSearch,
  supportsBrowserSettings,
  TEAM_SETTINGS_NAV,
} from "@quieter/app/features/settings/domain/settings-destination";
import {
  matchSettingsEntries,
  SETTINGS_SEARCH_ENTRIES,
} from "@quieter/app/features/settings/domain/settings-search";
import type { SettingsSearchEntry } from "@quieter/app/features/settings/domain/settings-search";
import { authClient } from "@quieter/app/lib/auth";
import { mailboxesQueryOptions } from "@quieter/app/lib/mailboxes-query";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { Button } from "@quieter/ui/button";
import { Checkbox, CheckboxIndicator } from "@quieter/ui/checkbox";
import { Input } from "@quieter/ui/input";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { HistoryState } from "@tanstack/react-router";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

import { consoleAccess } from "../../console/domain/console-access";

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
  const [activeId, setActiveId] = useState<string | null>(null);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate({ from: "/settings" });
  const { teamId, organizations } = useSettingsTeam();
  const { data } = useQuery(mailboxesQueryOptions());
  const userId = authClient.useSession().data?.user.id;
  if (previousSearchScope !== searchScope) {
    setPreviousSearchScope(searchScope);
    setQuery("");
    setIncludeOtherTeams(false);
    setActiveId(null);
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
          return entry.webOnly === true && !supportsBrowserSettings()
            ? []
            : [entry];
        }
        if (entry.scope === "team") {
          const target = TEAM_SETTINGS_NAV.find(
            (item) => item.view === entry.organizationView
          );
          const requiresAdmin =
            target !== undefined &&
            "console" in target &&
            consoleAccess[target.view] === "admin";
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
                description: `${team.name} / ${entry.description}`,
                id: `${entry.id}-${team.id}`,
                keywords: `${entry.keywords} ${team.name}`,
                organizationId: team.id,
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
                description: `${group.name} / Mailboxes / ${mailbox.displayName || mailbox.emailAddress} / ${entry.title}`,
                id: `${entry.id}-${mailbox.id}`,
                keywords: `${entry.keywords} ${mailbox.displayName ?? ""} ${mailbox.emailAddress} ${group.name}`,
                mailboxId: mailbox.id,
                organizationId: mailbox.organizationId,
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
  const highlightedIndex = Math.max(
    0,
    results.findIndex((entry) => entry.id === activeId)
  );
  const highlightedEntry = results.at(highlightedIndex);
  const clear = () => {
    setQuery("");
    setActiveId(null);
    setIncludeOtherTeams(false);
  };
  const select = (entry: SettingsSearchEntry) => {
    clear();
    onSelect(() => {
      const destination = TEAM_SETTINGS_NAV.find(
        (item) => item.view === entry.organizationView
      );
      if (destination && "console" in destination) {
        void navigate({
          search: {
            organizationId: entry.organizationId,
            view: destination.view,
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
      aria-activedescendant={
        highlightedEntry === undefined
          ? undefined
          : `${listId}-${highlightedEntry.id}`
      }
      aria-autocomplete="list"
      aria-controls={searching ? listId : undefined}
      aria-expanded={searching}
      aria-label="Search settings"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Input renders an input with an external settings listbox.
      role="combobox"
      size="sm"
      placeholder="Search settings"
      type="search"
      autoComplete="off"
      value={query}
      onChange={(event) => {
        setQuery(event.target.value);
        setActiveId(null);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Escape" && searching) {
          event.preventDefault();
          event.stopPropagation();
          clear();
          return;
        }
        if (results.length === 0) {
          return;
        }
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const offset = event.key === "ArrowDown" ? 1 : -1;
          const next =
            (highlightedIndex + offset + results.length) % results.length;
          setActiveId(results[next]?.id ?? null);
          listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
        }
        if (event.key === "Enter") {
          event.preventDefault();
          if (highlightedEntry !== undefined) {
            select(highlightedEntry);
          }
        }
      }}
    />
  );
  const resultContent = searching ? (
    <section aria-label="Search results" className="space-y-4">
      <SettingsPageHeader
        title="Search results"
        action={
          <label
            htmlFor={`${listId}-other-teams`}
            className="flex items-center gap-2 text-caption"
          >
            <Checkbox
              id={`${listId}-other-teams`}
              checked={includeOtherTeams}
              onCheckedChange={(checked) => {
                setIncludeOtherTeams(checked);
                setActiveId(null);
              }}
            >
              <CheckboxIndicator />
            </Checkbox>
            Include other teams
          </label>
        }
      />
      <output className="text-caption text-muted-fg">
        {results.length
          ? `${results.length} results`
          : "No settings match. Try a different word or include other teams."}
      </output>
      <div
        aria-label="Settings search results"
        className="space-y-1"
        id={listId}
        ref={listRef}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The search field retains focus while browsing results.
        role="listbox"
      >
        {results.map((entry, index) => (
          <Button
            aria-selected={index === highlightedIndex}
            data-active={index === highlightedIndex}
            id={`${listId}-${entry.id}`}
            key={entry.id}
            onClick={() => {
              select(entry);
            }}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The accessible option keeps the shared settings result appearance.
            role="option"
            tabIndex={-1}
            variant="result"
          >
            <span>
              <span className="block text-body-sm font-normal">
                {entry.title}
              </span>
              <span className="mt-1 block text-caption text-muted-fg">
                {entry.scope === "personal" ? "Personal / " : ""}
                {entry.description}
              </span>
            </span>
          </Button>
        ))}
      </div>
    </section>
  ) : null;
  return <>{children({ clear, input, results: resultContent, searching })}</>;
};
