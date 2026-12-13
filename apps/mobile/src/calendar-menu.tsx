import { Text, Icon, useColors } from "@quieter/ui-native";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { viewLabels, viewOptions } from "./calendar-data";
import type { CalendarView } from "./calendar-data";

export type ViewMenuProps = {
  view: CalendarView;
  onPick: (view: CalendarView) => void;
};
const styles = StyleSheet.create({
  buttonText: { fontSize: 15, fontWeight: "500" },
  menu: {
    borderRadius: 15,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 8px 24px #00000030",
    elevation: 8,
    left: 20,
    paddingVertical: 8,
    position: "absolute",
    width: 232,
  },
  menuIcon: { alignItems: "center", width: 20 },
  menuItem: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  viewButton: {
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 46,
    paddingRight: 12,
  },
});
export const ViewMenu = ({ view, onPick }: ViewMenuProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => {
          setMenuOpen(true);
        }}
        accessibilityRole="button"
        accessibilityLabel={`Calendar view, ${viewLabels[view]}`}
        accessibilityState={{ expanded: menuOpen }}
        style={({ pressed }) => [
          styles.viewButton,
          pressed && { opacity: 0.5 },
        ]}
      >
        <Text style={[styles.buttonText, { color: colors.text }]}>
          {viewLabels[view]}
        </Text>
        <Icon name="ChevronDown" size={15} color={colors.muted} />
      </Pressable>
      <Modal
        transparent
        visible={menuOpen}
        animationType="fade"
        onRequestClose={() => {
          setMenuOpen(false);
        }}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close view menu"
          onPress={() => {
            setMenuOpen(false);
          }}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.menu,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              top: insets.top + 102,
            },
          ]}
        >
          {viewOptions.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="menuitem"
              accessibilityState={{ selected: view === value }}
              style={styles.menuItem}
              onPress={() => {
                setMenuOpen(false);
                onPick(value);
              }}
            >
              <View style={styles.menuIcon}>
                {view === value && (
                  <Icon name="Check" size={16} color={colors.text} />
                )}
              </View>
              <Text style={[styles.buttonText, { color: colors.text }]}>
                {viewLabels[value]}
              </Text>
            </Pressable>
          ))}
        </View>
      </Modal>
    </>
  );
};
