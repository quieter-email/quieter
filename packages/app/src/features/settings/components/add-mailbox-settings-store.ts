import type { MailboxAccessGrant } from "@quieter/app/features/settings/components/mailbox-detail-mutation-types";
import { useCreateStore } from "@tanstack/react-store";

type AddMailboxSettingsState = {
  isStartingGmail: boolean;
  managedAddressMode: "domain" | "single";
  managedDisplayName: string;
  managedGrants: MailboxAccessGrant[];
  managedLocalPart: string;
  receiveWholeDomain: boolean;
};

const initialAddMailboxSettingsState: AddMailboxSettingsState = {
  isStartingGmail: false,
  managedAddressMode: "single",
  managedDisplayName: "",
  managedGrants: [],
  managedLocalPart: "",
  receiveWholeDomain: false,
};

export const useAddMailboxSettingsStore = () =>
  useCreateStore(initialAddMailboxSettingsState);
