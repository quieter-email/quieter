import { useCreateStore } from "@tanstack/react-store";

type AddMailboxSettingsState = {
  isStartingGmail: boolean;
  managedAccessMode: "private" | "shared";
  managedAddressMode: "domain" | "single";
  managedOwnerUserId: string;
  managedDisplayName: string;
  managedDivisionId: string | null;
  managedLocalPart: string;
  receiveWholeDomain: boolean;
};

const initialAddMailboxSettingsState: AddMailboxSettingsState = {
  isStartingGmail: false,
  managedAccessMode: "shared",
  managedAddressMode: "single",
  managedDisplayName: "",
  managedDivisionId: null,
  managedLocalPart: "",
  managedOwnerUserId: "",
  receiveWholeDomain: false,
};

export const useAddMailboxSettingsStore = () =>
  useCreateStore(initialAddMailboxSettingsState);
