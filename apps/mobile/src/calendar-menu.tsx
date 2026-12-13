import { Text, Icon, useColors } from "@quieter/ui-native";
import { useRef, useState } from "react";
import type { ComponentRef } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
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
  const trigger = useRef<ComponentRef<typeof Pressable>>(null);
  const { height } = useWindowDimensions();
  const [menuTop, setMenuTop] = useState<number>();
  return (
    <>
      <Pressable
        ref={trigger}
        onPress={() => {
          trigger.current?.measureInWindow((_, y, __, buttonHeight) => {
            setMenuTop(y + buttonHeight);
          });
        }}
        accessibilityRole="button"
        accessibilityLabel={`Calendar view, ${viewLabels[view]}`}
        accessibilityState={{ expanded: menuTop !== undefined }}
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
        statusBarTranslucent
        navigationBarTranslucent
        visible={menuTop !== undefined}
        animationType="fade"
        onRequestClose={() => {
          setMenuTop(undefined);
        }}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessibilityLabel="Close view menu"
          onPress={() => {
            setMenuTop(undefined);
          }}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.menu,
            {
              backgroundColor: colors.floating,
              borderColor: colors.border,
              maxHeight: Math.max(
                100,
                height - (menuTop ?? 0) - insets.bottom - 8
              ),
              top: menuTop,
            },
          ]}
        >
          <ScrollView bounces={false}>
            {viewOptions.map((value) => (
              <Pressable
                key={value}
                accessibilityRole="menuitem"
                accessibilityState={{ selected: view === value }}
                style={({ pressed }) => [
                  styles.menuItem,
                  pressed && { backgroundColor: colors.active },
                ]}
                onPress={() => {
                  setMenuTop(undefined);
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
          </ScrollView>
        </View>
      </Modal>
    </>
  );
};
