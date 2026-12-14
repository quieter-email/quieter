import { getSettingsReturnTo } from "@quieter/app/features/settings/components/mailboxes-settings-shared";
import { settingsDestinationSearch } from "@quieter/app/features/settings/domain/settings-destination";
import { settingsRouteApi } from "@quieter/app/lib/route-apis";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";

export const useMailboxRoute = () => {
  const consoleSearch = useSearch({
    from: "/_app/console",
    shouldThrow: false,
  });
  const settings = settingsRouteApi.useSearch({ shouldThrow: false });
  const navigate = useNavigate();
  const router = useRouter();
  const search = consoleSearch ?? settings;
  const organizationId = search?.organizationId ?? "";
  const mailboxView = search?.mailboxView ?? "list";
  const mailboxId = mailboxView === "list" ? (search?.mailboxId ?? "") : "";

  const mailboxLink = ({
    organizationId: teamId = organizationId,
    mailboxId: id,
    mailboxView: view,
  }: {
    organizationId?: string;
    mailboxId?: string;
    mailboxView?: "add" | "defaults";
  }) => {
    if (consoleSearch) {
      return {
        search: {
          mailboxId: id,
          mailboxView: view,
          organizationId: teamId,
          view: "mailboxes",
        },
        to: "/console",
      } as const;
    }
    const destination =
      view === "defaults"
        ? settingsDestinationSearch(
            { organizationView: "mailbox-defaults", tab: "organization" },
            teamId
          )
        : {
            ...settingsDestinationSearch(
              { mailboxId: id, tab: "mailboxes" },
              teamId
            ),
            mailboxView: view ?? ("list" as const),
          };
    return {
      search: { ...settings, ...destination },
      to: "/settings",
    } as const;
  };

  return {
    backToMailboxes: async () => {
      await navigate({ ...mailboxLink({}), replace: true });
    },
    from: settings?.from,
    gmail: search?.gmail,
    gmailReturnTo: (id?: string) =>
      consoleSearch
        ? router.buildLocation(mailboxLink({ mailboxId: id })).href
        : getSettingsReturnTo(id, id ? undefined : settings?.from),
    inConsole: Boolean(consoleSearch),
    mailboxId,
    mailboxLink,
    mailboxView,
    navigateToMailbox: async (id: string) => {
      await navigate(mailboxLink({ mailboxId: id }));
    },
    organizationId,
  };
};
