import type { consoleAccess } from "@quieter/mail/workspace";
import { Alert, Linking } from "react-native";

import { mobileAPIOrigin } from "./session";

type WebSection =
  | { tab: "account" | "billing" | "appearance" | "ai" | "connectors" }
  | {
      tab: "mailboxes";
      mailboxId?: string;
      organizationId?: string;
      section?: "new-mail-notifications" | "email-apps";
    }
  | {
      tab: "organization";
      organizationId?: string;
      organizationView?:
        | "overview"
        | "members"
        | "delivery"
        | "billing"
        | "divisions"
        | "agent-inboxes"
        | "mailbox-defaults";
    }
  | {
      view: keyof typeof consoleAccess;
      organizationId?: string;
      domainId?: string;
    };

export const openWeb = (section: WebSection) => {
  const consoleView = "view" in section;
  const url = new URL(consoleView ? "/console" : "/settings", mobileAPIOrigin);
  for (const [key, value] of Object.entries(section)) {
    if (value) {
      url.searchParams.set(key, value);
    }
  }
  const launch = async () => {
    try {
      await Linking.openURL(url.href);
    } catch {
      Alert.alert(
        consoleView ? "Could not open Console" : "Could not open Settings",
        "Please try again."
      );
    }
  };
  void launch();
};
