"use client";

import { KeyboardShortcutsDialog } from "@quieter/app/features/hotkeys/components/keyboard-shortcuts-dialog";
import {
  APP_SHORTCUT_EVENT_OPTIONS,
  claimAppShortcut,
} from "@quieter/app/features/hotkeys/domain/hotkey-guards";
import { useCharacterShortcutsEnabled } from "@quieter/app/features/settings/domain/shortcut-hints-setting";
import { useHotkey } from "@tanstack/react-hotkeys";
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
} from "react";
import type { PropsWithChildren } from "react";

import type { AppCommand } from "../domain/app-commands";

type ReadShortcutCommands = () => readonly AppCommand[];

type KeyboardShortcutsContextValue = {
  closeKeyboardShortcuts: () => void;
  isKeyboardShortcutsOpen: boolean;
  openKeyboardShortcuts: () => void;
  registerShortcutCommands: (read: ReadShortcutCommands) => () => void;
};

const KeyboardShortcutsContext =
  createContext<KeyboardShortcutsContextValue | null>(null);

export const KeyboardShortcutsProvider = ({ children }: PropsWithChildren) => {
  const characterShortcutsEnabled = useCharacterShortcutsEnabled();
  const [help, setHelp] = useState<{
    commands: readonly AppCommand[] | undefined;
  } | null>(null);
  const commands = useRef<ReadShortcutCommands | null>(null);
  const openKeyboardShortcuts = useCallback(() => {
    setHelp({ commands: commands.current?.() });
  }, []);
  const registerShortcutCommands = useCallback((read: ReadShortcutCommands) => {
    commands.current = read;
    return () => {
      if (commands.current === read) {
        commands.current = null;
      }
    };
  }, []);

  useHotkey(
    { key: "/", shift: true },
    (event) => {
      if (!claimAppShortcut(event)) {
        return;
      }
      openKeyboardShortcuts();
    },
    {
      ...APP_SHORTCUT_EVENT_OPTIONS,
      enabled: characterShortcutsEnabled,
      ignoreInputs: true,
    }
  );

  const value = useMemo<KeyboardShortcutsContextValue>(
    () => ({
      closeKeyboardShortcuts: () => {
        setHelp(null);
      },
      isKeyboardShortcutsOpen: help !== null,
      openKeyboardShortcuts,
      registerShortcutCommands,
    }),
    [help, openKeyboardShortcuts, registerShortcutCommands]
  );

  return (
    <KeyboardShortcutsContext.Provider value={value}>
      {children}
      {help === null ? null : (
        <KeyboardShortcutsDialog
          commands={help.commands}
          onOpenChange={(open) => {
            if (!open) {
              setHelp(null);
            }
          }}
          open
        />
      )}
    </KeyboardShortcutsContext.Provider>
  );
};

export const useKeyboardShortcuts = () => {
  const context = use(KeyboardShortcutsContext);
  if (!context) {
    throw new Error(
      "useKeyboardShortcuts must be used within KeyboardShortcutsProvider."
    );
  }
  return context;
};
