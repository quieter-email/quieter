export type ReminderNotificationEvent = Readonly<{
  id: string;
  mailboxId: string;
  reminderId: string;
  scheduleVersion: number;
  threadId?: string;
}>;

export type ReminderNotificationStatus =
  | "enabled"
  | "disabled"
  | "unsupported"
  | "blocked"
  | "storage-error";

export type ReminderNotifications = Readonly<{
  getStatus: () => Promise<ReminderNotificationStatus>;
  setEnabled: (enabled: boolean) => Promise<ReminderNotificationStatus>;
  show: (
    event: ReminderNotificationEvent
  ) => Promise<
    | "shown"
    | "duplicate"
    | "inactive"
    | Exclude<ReminderNotificationStatus, "enabled">
  >;
  showBatch: (events: ReminderNotificationEvent[]) => Promise<boolean>;
  onOpen: (listener: (event: ReminderNotificationEvent) => void) => () => void;
  onStatusChange: (
    listener: (status: ReminderNotificationStatus) => void
  ) => () => void;
}>;

type AppRuntime = {
  apiBaseURL?: string;
  fetch?: typeof globalThis.fetch;
  openDesktopSetup?: (setup: {
    expiresAt: Date;
    id: string;
    path: string;
    returnTo: string;
  }) => Promise<void>;
  openExternal?: (url: string) => void | Promise<void>;
  platform?: "desktop" | "web";
  reminderNotifications?: ReminderNotifications;
  signOutDesktopSession?: (sessionId: string) => Promise<void>;
};

export const appRuntime: AppRuntime = {};

export const configureAppRuntime = (options: AppRuntime) => {
  Object.assign(appRuntime, {
    apiBaseURL: options.apiBaseURL,
    fetch: options.fetch,
    openDesktopSetup: options.openDesktopSetup,
    openExternal: options.openExternal,
    platform: options.platform,
    reminderNotifications: options.reminderNotifications,
    signOutDesktopSession: options.signOutDesktopSession,
  });
};

export const getApiUrl = (pathname: string) =>
  appRuntime.apiBaseURL
    ? new URL(pathname, appRuntime.apiBaseURL).toString()
    : pathname;

export const appFetch: typeof globalThis.fetch = async (input, init) =>
  await (appRuntime.fetch ?? globalThis.fetch)(input, init);

export const openExternalUrl = async (url: string) => {
  if (appRuntime.openExternal) {
    await appRuntime.openExternal(url);
    return;
  }

  window.location.assign(url);
};
