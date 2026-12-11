import { Button, Host, Menu, Picker, Section, Text } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  frame,
  menuOrder,
  tag,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { useColorScheme } from "react-native";

import { viewLabels, viewOptions } from "./calendar-data";
import type { CalendarView } from "./calendar-data";
import type { ViewMenuProps } from "./calendar-menu";
import { useColors } from "./ui";

export const ViewMenu = ({ view, onPick, showCalendars }: ViewMenuProps) => {
  const colors = useColors();
  const scheme = useColorScheme();
  return (
    <Host
      colorScheme={scheme ?? undefined}
      style={{
        backgroundColor: colors.control,
        borderRadius: 13,
        height: 44,
        width: 110,
      }}
    >
      <Menu
        label={viewLabels[view]}
        systemImage="chevron.down"
        modifiers={[
          accessibilityLabel("Calendar view"),
          frame({ height: 44, width: 110 }),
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
        {showCalendars && (
          <Section>
            <Button
              label="Calendars"
              systemImage="calendar"
              onPress={showCalendars}
            />
          </Section>
        )}
      </Menu>
    </Host>
  );
};
