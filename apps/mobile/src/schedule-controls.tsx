import { Text, IconButton, useColors } from "@quieter/ui-native";
import DateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { createContext, useContext, useImperativeHandle, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const scheduleTimeError = (date: Date) => {
  const now = new Date();
  const latest = new Date(now);
  latest.setUTCFullYear(latest.getUTCFullYear() + 5);
  if (
    !Number.isFinite(date.getTime()) ||
    date.getTime() < now.getTime() + 60_000 ||
    date > latest
  ) {
    return "Choose a time at least a minute from now and within five years.";
  }
  return null;
};

type SheetProps = {
  children: ReactNode;
  close: () => void;
  title: string;
  busy?: boolean;
  covered?: boolean;
};
const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: "rgba(10,10,11,0.34)",
    flex: 1,
    justifyContent: "flex-end",
  },
  covered: { display: "none" },
  handle: {
    alignSelf: "center",
    borderRadius: 4,
    height: 4,
    marginBottom: 10,
    width: 36,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    paddingLeft: 20,
    paddingRight: 6,
  },
  label: { fontSize: 14, lineHeight: 21 },
  row: { alignItems: "center", flexDirection: "row", gap: 12, minHeight: 44 },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: "96%",
    paddingTop: 12,
  },
  stretch: { flex: 1 },
  text: { fontSize: 15, lineHeight: 22 },
  title: { flex: 1, fontSize: 20, fontWeight: "500", lineHeight: 26 },
});
const SheetClose = createContext<RefObject<(() => void) | null> | null>(null);

// UIKit needs a single presentation while a picker, details and editor swap.
export const SheetFlow = ({ children }: { children: ReactNode }) => {
  const close = useRef<() => void>(null);
  return (
    <Modal
      transparent
      animationType="slide"
      onRequestClose={() => {
        close.current?.();
      }}
    >
      <SheetClose.Provider value={close}>{children}</SheetClose.Provider>
    </Modal>
  );
};

export const Sheet = ({
  children,
  close,
  title,
  busy = false,
  covered = false,
}: SheetProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const flow = useContext(SheetClose);
  const dismiss = () => {
    if (!busy) {
      close();
    }
  };
  useImperativeHandle(covered ? null : flow, () => dismiss);
  const content = (
    <KeyboardAvoidingView
      behavior="padding"
      style={[
        styles.backdrop,
        { paddingTop: insets.top },
        covered && styles.covered,
      ]}
    >
      <View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          {
            backgroundColor: colors.background,
            paddingBottom: Math.max(16, insets.bottom),
          },
        ]}
      >
        <View style={[styles.handle, { backgroundColor: colors.border }]} />
        <View style={styles.header}>
          <Text
            accessibilityRole="header"
            style={[styles.title, { color: colors.text }]}
            numberOfLines={3}
          >
            {title}
          </Text>
          <IconButton
            name="X"
            color={colors.muted}
            label="Close"
            disabled={busy}
            onPress={close}
          />
        </View>
        {children}
      </View>
    </KeyboardAvoidingView>
  );
  if (flow) {
    return content;
  }
  return (
    <Modal transparent animationType="slide" onRequestClose={dismiss}>
      {content}
    </Modal>
  );
};

export const DateField = ({
  date,
  disabled = false,
  label,
  onChange,
  timeZone,
  allDay,
}: {
  date: Date;
  disabled?: boolean;
  label: string;
  onChange: (date: Date) => void;
  timeZone?: string;
  allDay: boolean;
}) => {
  const colors = useColors();
  const modes: ("date" | "time")[] = allDay ? ["date"] : ["date", "time"];
  return (
    <View style={styles.row}>
      <Text style={[styles.label, styles.stretch, { color: colors.muted }]}>
        {label}
      </Text>
      {modes.map((mode) => {
        const name = `${label} ${mode}`;
        if (Platform.OS === "ios") {
          return (
            <DateTimePicker
              key={mode}
              accessibilityLabel={name}
              disabled={disabled}
              mode={mode}
              value={date}
              timeZoneName={timeZone}
              display="compact"
              onValueChange={(_, value) => {
                onChange(value);
              }}
            />
          );
        }
        return (
          <Pressable
            key={mode}
            accessibilityRole="button"
            accessibilityLabel={name}
            disabled={disabled}
            style={styles.row}
            onPress={() => {
              DateTimePickerAndroid.open({
                mode,
                onValueChange: (_, value) => {
                  onChange(value);
                },
                timeZoneName: timeZone,
                value: date,
              });
            }}
          >
            <Text style={[styles.text, { color: colors.text }]}>
              {mode === "date"
                ? date.toLocaleDateString(undefined, { timeZone })
                : date.toLocaleTimeString(undefined, {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZone,
                  })}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};
