import { setupRenderer } from "@better-auth/electron/preload";
import { contextBridge, ipcRenderer } from "electron";

import {
  DESKTOP_APP_ORIGIN,
  reminderNotificationEvent,
  reminderNotificationResult,
  reminderNotificationStatus,
  signOutCleanupCommand,
} from "../shared/bridge";
import type { DesktopBridge } from "../shared/bridge";

setupRenderer();

contextBridge.exposeInMainWorld("quieterDesktop", {
  apiBaseURL: DESKTOP_APP_ORIGIN,
  onSignOutCleanup: (listener) => {
    const receive = async (
      _event: Electron.IpcRendererEvent,
      input: unknown
    ) => {
      const command = signOutCleanupCommand.parse(input);
      let success = true;
      try {
        await listener(command);
      } catch {
        success = false;
      }
      if (command.phase !== "release") {
        await ipcRenderer.invoke("quieter:sign-out-cleanup-ack", {
          phase: command.phase,
          requestId: command.requestId,
          success,
        });
      }
    };
    const receiveCommand = (
      event: Electron.IpcRendererEvent,
      input: unknown
    ) => {
      void (async () => {
        try {
          await receive(event, input);
        } catch {
          // Navigation can invalidate a pending IPC acknowledgement.
        }
      })();
    };
    ipcRenderer.on("quieter:sign-out-cleanup", receiveCommand);
    return () => {
      ipcRenderer.removeListener("quieter:sign-out-cleanup", receiveCommand);
    };
  },
  openExternal: async (url: string): Promise<void> => {
    await ipcRenderer.invoke("quieter:open-external", url);
  },
  platform: process.platform,
  reminderNotifications: {
    getStatus: async () =>
      reminderNotificationStatus.parse(
        await ipcRenderer.invoke("quieter:reminder-notification-status")
      ),
    onOpen: (listener) => {
      let subscribed = true;
      const receive = () => {
        void (async () => {
          try {
            const input: unknown = await ipcRenderer.invoke(
              "quieter:reminder-notification-take-open"
            );
            const parsed = reminderNotificationEvent.safeParse(input);
            if (subscribed && parsed.success) {
              listener(parsed.data);
            }
          } catch {
            // A navigation can replace the subscribing renderer.
          }
        })();
      };
      ipcRenderer.on("quieter:reminder-notification-open", receive);
      receive();
      return () => {
        subscribed = false;
        ipcRenderer.removeListener(
          "quieter:reminder-notification-open",
          receive
        );
      };
    },
    onStatusChange: (listener) => {
      const receive = (_event: Electron.IpcRendererEvent, input: unknown) => {
        const status = reminderNotificationStatus.safeParse(input);
        if (status.success) {
          listener(status.data);
        }
      };
      ipcRenderer.on("quieter:reminder-notification-status", receive);
      return () => {
        ipcRenderer.removeListener(
          "quieter:reminder-notification-status",
          receive
        );
      };
    },
    setEnabled: async (enabled) =>
      reminderNotificationStatus.parse(
        await ipcRenderer.invoke(
          "quieter:reminder-notification-enabled",
          enabled
        )
      ),
    show: async (event) =>
      reminderNotificationResult.parse(
        await ipcRenderer.invoke("quieter:reminder-notification-show", event)
      ),
    showBatch: async (events) =>
      (await ipcRenderer.invoke(
        "quieter:reminder-notification-show-batch",
        events
      )) === true,
  },
  setReminderNotificationUser: async (userId) => {
    await ipcRenderer.invoke("quieter:reminder-notification-user", userId);
  },
  setTitleBarColors: async (colors: {
    background: string;
    foreground: string;
  }): Promise<void> => {
    await ipcRenderer.invoke("quieter:set-title-bar-colors", colors);
  },
  signOut: async (sessionId) => {
    await ipcRenderer.invoke("better-auth:signOut", sessionId);
  },
} satisfies DesktopBridge);
