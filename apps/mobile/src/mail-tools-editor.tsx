import { Action, Text, TextInput, useColors } from "@quieter/ui-native";
import type { ReactNode } from "react";
import { Alert, ScrollView, StyleSheet, View } from "react-native";

import type { MobileClient } from "./data";
import { mailErrorMessage } from "./reader-error";
import { Sheet } from "./schedule-controls";
import { SettingsRow, SettingsStatus } from "./settings-components";
import type { Mailbox } from "./sidebar";

export type ToolProps = {
  client: MobileClient;
  mailbox: Mailbox;
};

export const ToolStatus = ({
  query,
  empty,
}: {
  query: {
    isPending: boolean;
    isPaused: boolean;
    isError: boolean;
    refetch: () => Promise<unknown>;
  };
  empty?: string;
}) => {
  if (query.isError) {
    return (
      <SettingsStatus
        title="Couldn’t load this list."
        retry={() => void query.refetch()}
      />
    );
  }
  if (query.isPaused) {
    return <SettingsStatus title="Offline. Reconnect to refresh." />;
  }
  if (query.isPending) {
    return <SettingsStatus title="Loading…" busy />;
  }
  return empty ? <SettingsStatus title={empty} /> : null;
};

export const ToolEditor = ({
  children,
  title,
  close,
  busy,
  error,
  dirty,
  save,
  remove,
  action = "Save",
}: {
  children: ReactNode;
  title: string;
  close: () => void;
  busy: boolean;
  error: unknown;
  dirty?: boolean;
  save?: (() => void) | null;
  action?: string;
  remove?: { title: string; description: string; confirm: () => void };
}) => {
  const colors = useColors();
  const dismiss = () => {
    if (busy) {
      return;
    }
    if (dirty !== true) {
      close();
      return;
    }
    Alert.alert("Discard changes?", "Your edits won’t be saved.", [
      { style: "cancel", text: "Keep editing" },
      { onPress: close, style: "destructive", text: "Discard" },
    ]);
  };
  return (
    <Sheet title={title} close={dismiss} busy={busy}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        {children}
        {remove && (
          <SettingsRow
            danger
            label={remove.title}
            disabled={busy}
            onPress={() => {
              Alert.alert(`${remove.title}?`, remove.description, [
                { style: "cancel", text: "Keep" },
                {
                  onPress: remove.confirm,
                  style: "destructive",
                  text: remove.title,
                },
              ]);
            }}
          />
        )}
        {error !== null && error !== undefined && (
          <Text accessibilityRole="alert" style={{ color: colors.danger }}>
            {mailErrorMessage(error)}
          </Text>
        )}
      </ScrollView>
      {save !== undefined && (
        <View style={styles.footer}>
          <View style={styles.fill}>
            <Action
              label="Cancel"
              secondary
              onPress={dismiss}
              disabled={busy}
            />
          </View>
          <View style={styles.fill}>
            <Action
              label={busy ? "Working…" : action}
              onPress={() => save?.()}
              disabled={busy || !save}
            />
          </View>
        </View>
      )}
    </Sheet>
  );
};

export const ToolField = ({
  label,
  value,
  onChange,
  limit,
  multiline = false,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  limit: number;
  multiline?: boolean;
  disabled: boolean;
}) => {
  const colors = useColors();
  return (
    <TextInput
      accessibilityLabel={label}
      editable={!disabled}
      placeholder={label}
      placeholderTextColor={colors.muted}
      value={value}
      onChangeText={onChange}
      maxLength={limit}
      multiline={multiline}
      style={[
        styles.field,
        multiline && styles.multiline,
        { backgroundColor: colors.section, color: colors.text },
      ]}
    />
  );
};

const styles = StyleSheet.create({
  content: { gap: 12, padding: 20 },
  field: {
    borderRadius: 10,
    fontSize: 15,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  fill: { flex: 1 },
  footer: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  multiline: { minHeight: 128, textAlignVertical: "top" },
});
