import { Text, Icon, useColors } from "@quieter/ui-native";
import type { IconName } from "@quieter/ui-native";
import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type ReaderMenuItem = {
  icon: IconName;
  label: string;
  nativeIcon:
    | "arrowshape.turn.up.right"
    | "arrowshape.turn.up.left"
    | "arrowshape.turn.up.left.2"
    | "star"
    | "envelope"
    | "tray"
    | "trash"
    | "clock"
    | "doc.text"
    | "bell"
    | "person"
    | "tag"
    | "magnifyingglass"
    | "calendar"
    | "exclamationmark.shield";
  onPress: () => void;
  detail?: string;
  destructive?: boolean;
};

export type ReaderMenuProps = {
  disabled?: boolean;
  groups: ReaderMenuItem[][];
  side?: "above" | "below";
  label: string;
  trigger: IconName;
};

export const ReaderMenu = ({
  disabled,
  groups,
  label,
  side = "above",
  trigger,
}: ReaderMenuProps) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled, expanded: open }}
        disabled={disabled}
        onPress={() => {
          setOpen(true);
        }}
        style={({ pressed }) => [
          styles.trigger,
          (pressed || disabled === true) && styles.dim,
        ]}
      >
        <Icon name={trigger} />
      </Pressable>
      <Modal
        animationType="fade"
        navigationBarTranslucent
        onRequestClose={() => {
          setOpen(false);
        }}
        statusBarTranslucent
        transparent
        visible={open}
      >
        <View accessibilityViewIsModal style={styles.overlay}>
          <Pressable
            accessibilityLabel="Close menu"
            accessibilityRole="button"
            onPress={() => {
              setOpen(false);
            }}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              styles.panel,
              {
                backgroundColor: colors.floating,
                borderColor: colors.border,
                ...(side === "below"
                  ? { top: insets.top + 56 }
                  : { bottom: insets.bottom + 80 }),
                maxHeight: Math.max(
                  100,
                  height - insets.bottom - insets.top - 96
                ),
              },
            ]}
          >
            <ScrollView bounces={false}>
              {groups
                .filter((items) => items.length > 0)
                .map((items, index) => (
                  <View
                    key={items[0]?.label}
                    style={[
                      index > 0 && styles.divider,
                      { borderColor: colors.border },
                    ]}
                  >
                    {items.map((item) => {
                      const color =
                        item.destructive === true ? colors.danger : colors.text;
                      return (
                        <Pressable
                          accessibilityLabel={
                            item.detail
                              ? `${item.label}, ${item.detail}`
                              : item.label
                          }
                          accessibilityRole="menuitem"
                          key={item.label}
                          onPress={() => {
                            setOpen(false);
                            item.onPress();
                          }}
                          style={({ pressed }) => [
                            styles.item,
                            pressed && { backgroundColor: colors.active },
                          ]}
                        >
                          <Icon color={color} name={item.icon} size={16} />
                          <View style={styles.itemText}>
                            <Text
                              style={{ color, fontSize: 15, lineHeight: 20 }}
                            >
                              {item.label}
                            </Text>
                            {item.detail ? (
                              <Text
                                numberOfLines={1}
                                style={{ color: colors.muted, fontSize: 13 }}
                              >
                                {item.detail}
                              </Text>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  dim: { opacity: 0.45 },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 4,
    paddingTop: 4,
  },
  item: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  itemText: { flex: 1, gap: 2 },
  overlay: { flex: 1 },
  panel: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 6px 16px rgba(0,0,0,0.12)",
    maxWidth: "90%",
    padding: 8,
    position: "absolute",
    right: 20,
    width: 276,
  },
  trigger: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
    minHeight: 50,
    minWidth: 48,
  },
});
