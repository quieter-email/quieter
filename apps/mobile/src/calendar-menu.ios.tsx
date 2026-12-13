import { HStack, Host, Image, Menu, Picker, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  font,
  frame,
  menuIndicator,
  menuOrder,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useColors } from "@quieter/ui-native";
import { useColorScheme } from "react-native";

import { viewLabels, viewOptions } from "./calendar-data";
import type { CalendarView } from "./calendar-data";
import type { ViewMenuProps } from "./calendar-menu";

export const ViewMenu = ({ view, onPick }: ViewMenuProps) => {
  const colors = useColors();
  const scheme = useColorScheme();
  return (
    <Host
      colorScheme={scheme ?? undefined}
      style={{
        height: 44,
        width: 110,
      }}
    >
      <Menu
        label={
          <HStack
            spacing={10}
            modifiers={[
              frame({ alignment: "leading", height: 44, width: 110 }),
            ]}
          >
            <Text modifiers={[font({ size: 15, weight: "medium" })]}>
              {viewLabels[view]}
            </Text>
            <Image systemName="chevron.down" size={11} color={colors.muted} />
          </HStack>
        }
        modifiers={[
          accessibilityLabel(`Calendar view, ${viewLabels[view]}`),
          menuIndicator("hidden"),
          menuOrder("fixed"),
          tint(colors.text),
        ]}
      >
        <Picker<CalendarView> selection={view} onSelectionChange={onPick}>
          {viewOptions.map((value) => (
            <Text key={value} modifiers={[tag(value)]}>
              {viewLabels[value]}
            </Text>
          ))}
        </Picker>
      </Menu>
    </Host>
  );
};
