import { Text, useColors } from "@quieter/ui-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { labelColor } from "./label-color";

export const labelStyles = [
  { label: "Dot", value: "dot" },
  { label: "Outline", value: "outline" },
  { label: "Filled", value: "soft" },
] as const;

type LabelStyle = (typeof labelStyles)[number]["value"];
const storageKey = "quieter:label-style";
let write = Promise.resolve();

const persist = async (value: LabelStyle) => {
  await write;
  try {
    await AsyncStorage.setItem(storageKey, value);
  } catch {
    Alert.alert(
      "Couldn’t save your label style",
      "The change only applies for this session."
    );
  }
};

export const MailLabelPreference = createContext<{
  style: LabelStyle;
  select: (style: LabelStyle) => void;
} | null>(null);

export const MailLabelProvider = ({ children }: { children: ReactNode }) => {
  const [style, setStyle] = useState<LabelStyle>();
  useEffect(() => {
    const restore = async () => {
      try {
        await write;
        const saved = await AsyncStorage.getItem(storageKey);
        const choice = labelStyles.find(({ value }) => value === saved);
        if (choice) {
          setStyle((current) => current ?? choice.value);
        }
      } catch {
        // The device may not expose persistent storage.
      }
    };
    void restore();
  }, []);
  const preference = useMemo(
    () => ({
      select: (next: LabelStyle) => {
        setStyle(next);
        write = persist(next);
      },
      style: style ?? "dot",
    }),
    [style]
  );
  return (
    <MailLabelPreference value={preference}>{children}</MailLabelPreference>
  );
};

export const MailLabel = ({
  name,
  color,
}: {
  name: string;
  color?: string | null;
}) => {
  const colors = useColors();
  const style = useContext(MailLabelPreference)?.style ?? "dot";
  const tint = labelColor(color);
  return (
    <View
      style={[
        styles.row,
        style !== "dot" && styles.pill,
        style === "outline" && { borderColor: `${tint}99`, borderWidth: 1 },
        style === "soft" && { backgroundColor: `${tint}30` },
      ]}
    >
      {style === "dot" && (
        <View style={[styles.dot, { backgroundColor: tint }]} />
      )}
      <Text
        numberOfLines={1}
        style={[
          styles.name,
          { color: style === "dot" ? colors.muted : colors.text },
        ]}
      >
        {name}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  dot: { borderRadius: 3, height: 6, width: 6 },
  name: { flexShrink: 1, fontSize: 12, lineHeight: 17 },
  pill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  row: {
    alignItems: "center",
    alignSelf: "flex-start",
    flexDirection: "row",
    flexShrink: 1,
    gap: 6,
    maxWidth: "100%",
  },
});
