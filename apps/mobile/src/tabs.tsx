import { Text, FloatingBar, Icon, useColors } from "@quieter/ui-native";
import { useState } from "react";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Tabs } from "react-native-screens";

const tabs = [
  { icon: "Mail", name: "Mail", symbol: "envelope" },
  { icon: "CalendarDays", name: "Calendar", symbol: "calendar" },
  { icon: "Sparkles", name: "Assistant", symbol: "sparkles" },
] as const;
export type Tab = (typeof tabs)[number]["name"];

export const AppTabs = ({
  tab,
  select,
  hidden,
  children,
}: {
  tab: Tab;
  select: (tab: Tab) => void;
  hidden: boolean;
  children: Record<Tab, ReactNode>;
}) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [provenance, setProvenance] = useState(0);
  if (Platform.OS === "ios") {
    return (
      <Tabs.Host
        ios={{ tabBarTintColor: colors.primary }}
        nativeContainerStyle={{ backgroundColor: colors.background }}
        navStateRequest={{ baseProvenance: provenance, selectedScreenKey: tab }}
        onTabSelected={({ nativeEvent }) => {
          const item = tabs.find(
            ({ name }) => name === nativeEvent.selectedScreenKey
          );
          if (item) {
            setProvenance(nativeEvent.provenance);
            select(item.name);
          }
        }}
        tabBarHidden={hidden}
      >
        {tabs.map(({ name, symbol }) => (
          <Tabs.Screen
            key={name}
            screenKey={name}
            title={name}
            ios={{
              icon: { name: symbol, type: "sfSymbol" },
              overrideScrollViewContentInsetAdjustmentBehavior: false,
            }}
          >
            {children[name]}
          </Tabs.Screen>
        ))}
      </Tabs.Host>
    );
  }
  return (
    <View className="flex-1">
      {tabs.map(({ name }) => (
        <View key={name} style={tab === name ? styles.shown : styles.hidden}>
          {children[name]}
        </View>
      ))}
      {!hidden && (
        <View
          style={[styles.position, { bottom: Math.max(12, insets.bottom) }]}
          accessibilityRole="tablist"
        >
          <FloatingBar>
            {tabs.map(({ name, icon }) => {
              const selected = name === tab;
              const tint = selected ? colors.text : colors.muted;
              return (
                <Pressable
                  key={name}
                  onPress={() => {
                    select(name);
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  style={({ pressed }) => [
                    styles.tab,
                    (selected || pressed) && { backgroundColor: colors.active },
                  ]}
                >
                  <Icon name={icon} size={17} color={tint} />
                  <Text
                    maxFontSizeMultiplier={1.4}
                    numberOfLines={1}
                    style={[
                      styles.label,
                      { color: tint },
                      selected && styles.selected,
                    ]}
                  >
                    {name}
                  </Text>
                </Pressable>
              );
            })}
          </FloatingBar>
        </View>
      )}
    </View>
  );
};
const styles = StyleSheet.create({
  hidden: { display: "none" },
  label: { fontSize: 12 },
  position: { left: 20, position: "absolute", right: 20 },
  selected: { fontWeight: "500" },
  shown: { flex: 1 },
  tab: {
    alignItems: "center",
    borderRadius: 15,
    flex: 1,
    gap: 3,
    justifyContent: "center",
    minHeight: 50,
    paddingVertical: 6,
  },
});
