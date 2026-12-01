import { useCreateStore } from "@tanstack/react-store";

type AddMailboxSettingsState = {
  isManagedFormVisible: boolean;
  isStartingGmail: boolean;
  managedAccessMode: "private" | "shared";
  managedAddressMode: "domain" | "single";
  managedOwnerUserId: string;
  managedDisplayName: string;
  managedDivisionId: string | null;
  managedDomain: string | undefined;
  managedLocalPart: string;
  receiveWholeDomain: boolean;
};

const initialAddMailboxSettingsState: AddMailboxSettingsState = {
  isManagedFormVisible: false,
  isStartingGmail: false,
  managedAccessMode: "shared",
  managedAddressMode: "single",
  managedDisplayName: "",
  managedDivisionId: null,
  managedDomain: undefined,
  managedLocalPart: "",
  managedOwnerUserId: "",
  receiveWholeDomain: false,
};

export const useAddMailboxSettingsStore = () =>
  useCreateStore(initialAddMailboxSettingsState);
