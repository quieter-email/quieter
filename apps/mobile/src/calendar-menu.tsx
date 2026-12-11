import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { viewLabels, viewOptions } from "./calendar-data";
import type { CalendarView } from "./calendar-data";
import { Icon, useColors } from "./ui";

export type ViewMenuProps = {
  view: CalendarView;
  onPick: (view: CalendarView) => void;
  showCalendars?: () => void;
};
const styles = StyleSheet.create({
  buttonText: { fontSize: 15, fontWeight: "600" },
  menu: {
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 8px 24px #00000030",
    elevation: 8,
    left: 16,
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
    borderRadius: 13,
    flexDirection: "row",
    gap: 8,
    height: 44,
    paddingLeft: 16,
    paddingRight: 12,
  },
});
export const ViewMenu = ({ view, onPick, showCalendars }: ViewMenuProps) => {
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
        style={[styles.viewButton, { backgroundColor: colors.control }]}
      >
        <Text style={[styles.buttonText, { color: colors.text }]}>
          {viewLabels[view]}
        </Text>
        <Icon name="ChevronDown" size={16} color={colors.muted} />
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
              backgroundColor: colors.control,
              borderColor: colors.border,
              top: insets.top + 108,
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
          {showCalendars && (
            <Pressable
              accessibilityRole="menuitem"
              style={[
                styles.menuItem,
                {
                  borderTopColor: colors.border,
                  borderTopWidth: StyleSheet.hairlineWidth,
                },
              ]}
              onPress={() => {
                setMenuOpen(false);
                showCalendars();
              }}
            >
              <View style={styles.menuIcon}>
                <Icon name="CalendarDays" size={16} color={colors.muted} />
              </View>
              <Text style={[styles.buttonText, { color: colors.text }]}>
                Calendars
              </Text>
            </Pressable>
          )}
        </View>
      </Modal>
    </>
  );
};
