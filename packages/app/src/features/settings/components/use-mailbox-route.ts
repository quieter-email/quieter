import { useOptionalSettingsLocation } from "@quieter/app/features/settings/components/settings-location-context";
import { settingsDestination } from "@quieter/app/features/settings/domain/settings-destination";
import { openSettings } from "@quieter/app/features/settings/domain/settings-location";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";

/** Mailbox pages appear in the settings dialog and, on their own, in Console. */
export const useMailboxRoute = () => {
  const consoleSearch = useSearch({
    from: "/_app/console",
    shouldThrow: false,
  });
  const gmail = useSearch({ select: (search) => search.gmail, strict: false });
  const settings = useOptionalSettingsLocation();
  const navigate = useNavigate();
  const router = useRouter();
  const search = settings ?? consoleSearch;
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
    if (settings === null) {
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
    return {
      search: openSettings(
        view === "defaults"
          ? settingsDestination(
              { organizationView: "mailbox-defaults", tab: "organization" },
              teamId
            )
          : {
              ...settingsDestination(
                { mailboxId: id, tab: "mailboxes" },
                teamId
              ),
              mailboxView: view ?? "list",
            }
      ),
      to: ".",
    } as const;
  };

  return {
    backToMailboxes: async () => {
      await navigate({ ...mailboxLink({}), replace: true });
    },
    gmail,
    gmailReturnTo: (id?: string) =>
      router.buildLocation(mailboxLink({ mailboxId: id })).href,
    inConsole: settings === null,
    mailboxId,
    mailboxLink,
    mailboxView,
    navigateToMailbox: async (id: string) => {
      await navigate(mailboxLink({ mailboxId: id }));
    },
    organizationId,
  };
};
