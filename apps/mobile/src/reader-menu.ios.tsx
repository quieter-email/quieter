import { Button, Host, Image, Menu, Section } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  disabled as disableMenu,
  frame,
  menuIndicator,
  menuOrder,
} from "@expo/ui/swift-ui/modifiers";
import { useColors } from "@quieter/ui-native";
import { useColorScheme } from "react-native";

import type { ReaderMenuProps } from "./reader-menu";

export const ReaderMenu = ({
  disabled,
  groups,
  label,
  trigger,
}: ReaderMenuProps) => {
  const colors = useColors();
  const scheme = useColorScheme();
  return (
    <Host
      colorScheme={scheme ?? undefined}
      style={{ flex: 1, height: 50, minWidth: 48 }}
    >
      <Menu
        label={
          <Image
            color={colors.text}
            modifiers={[frame({ height: 50, width: 48 })]}
            size={17}
            systemName={trigger === "AlarmClock" ? "alarm" : "ellipsis"}
          />
        }
        modifiers={[
          accessibilityLabel(label),
          disableMenu(disabled ?? false),
          menuIndicator("hidden"),
          menuOrder("fixed"),
        ]}
      >
        {groups
          .filter((items) => items.length > 0)
          .map((items) => (
            <Section key={items[0]?.label}>
              {items.map((item) => (
                <Button
                  key={item.label}
                  label={item.label}
                  onPress={() => {
                    item.onPress();
                  }}
                  role={item.destructive === true ? "destructive" : "default"}
                  systemImage={item.nativeIcon}
                />
              ))}
            </Section>
          ))}
      </Menu>
    </Host>
  );
};
