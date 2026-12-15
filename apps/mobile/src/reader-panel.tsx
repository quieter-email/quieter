import { Text, useColors } from "@quieter/ui-native";
import type { ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";

import { Sheet } from "./schedule-controls";

export const ReaderPanel = <Tab extends string>({
  children,
  covered,
  close,
  header,
  onChange,
  tabs,
  title,
  value,
}: {
  children: ReactNode;
  covered?: boolean;
  close: () => void;
  header?: ReactNode;
  onChange: (tab: Tab) => void;
  tabs: readonly { value: Tab; label: string; disabled?: boolean }[];
  title: string;
  value: Tab;
}) => {
  const colors = useColors();
  const { height } = useWindowDimensions();
  return (
    <Sheet covered={covered} title={title} close={close}>
      <View style={{ flexShrink: 1, height: height * 0.75 }}>
        {header}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityRole="tablist"
          contentContainerStyle={styles.tabRow}
          style={[styles.tabs, { backgroundColor: colors.section }]}
        >
          {tabs.map((tab) => (
            <Pressable
              key={tab.value}
              accessibilityRole="tab"
              accessibilityState={{
                disabled: tab.disabled,
                selected: value === tab.value,
              }}
              disabled={tab.disabled}
              onPress={() => {
                onChange(tab.value);
              }}
              style={({ pressed }) => [
                styles.tab,
                (value === tab.value || pressed) && {
                  backgroundColor: colors.control,
                },
                tab.disabled === true && styles.dim,
              ]}
            >
              <Text
                style={[
                  styles.label,
                  { color: value === tab.value ? colors.text : colors.muted },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
        {children}
      </View>
    </Sheet>
  );
};

const styles = StyleSheet.create({
  dim: { opacity: 0.5 },
  label: { fontSize: 14, lineHeight: 20, textAlign: "center" },
  tab: {
    alignItems: "center",
    borderRadius: 8,
    flexGrow: 1,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  tabRow: { flexDirection: "row", flexGrow: 1, padding: 4 },
  tabs: {
    borderRadius: 11,
    flexGrow: 0,
    flexShrink: 0,
    marginHorizontal: 20,
    marginVertical: 12,
  },
});
